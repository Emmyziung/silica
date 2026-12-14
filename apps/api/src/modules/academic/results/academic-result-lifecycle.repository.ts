import type { AcademicResultStatus } from "../../../generated/prisma/enums.js";
import type { Prisma } from "../../../generated/prisma/client.js";
import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { pageWindow, type AcademicPage } from "../academic.schema.js";
import { academicResultFields, AcademicResultRepository } from "./academic-result.repository.js";

type CaseTarget = { classId: string; studentId: string; id: string };
type Result = NonNullable<Awaited<ReturnType<AcademicResultRepository["result"]>>>;
const caseFields = { offeringId: true, enrollmentId: true, studentId: true, reason: true, openedAt: true } as const;
const student = { select: { id: true, firstName: true, middleName: true, lastName: true, admissionNumber: true } } as const;
const queueOffering = { select: { classId: true, subjectId: true, classroom: { select: { name: true } }, subject: { select: { name: true } } } } as const;
const publicationFields = { version: true, resultRevision: true, publishedAt: true, scores: true, grade: true, passed: true, totalHundredths: true } as const;
type QueueScope = { classId?: string | undefined; subjectId?: string | undefined };

export class AcademicResultLifecycleRepository {
  constructor(private readonly db: TenantTransaction, private readonly schoolId: string, private readonly termId: string) {}

  correction(offeringId: string, enrollmentId: string) {
    return this.db.academicResultCorrection.findFirst({
      where: { schoolId: this.schoolId, termId: this.termId, offeringId, enrollmentId, closedAt: null },
      select: caseFields,
    });
  }

  openCorrection(offeringId: string, enrollment: CaseTarget, reason: string, openedAt: Date) {
    const key = { schoolId: this.schoolId, offeringId, enrollmentId: enrollment.id };
    return this.db.academicResultCorrection.upsert({
      where: { schoolId_offeringId_enrollmentId: key },
      create: { ...key, termId: this.termId, classId: enrollment.classId, studentId: enrollment.studentId, reason, openedAt },
      update: { reason, openedAt, closedAt: null },
      select: caseFields,
    });
  }

  closeCorrection(offeringId: string, enrollmentId: string, closedAt: Date) {
    return this.db.academicResultCorrection.updateMany({
      where: { schoolId: this.schoolId, termId: this.termId, offeringId, enrollmentId, closedAt: null },
      data: { closedAt },
    });
  }

  appendPublication(result: Result, publishedAt: Date) {
    const { id, scores, totalHundredths, grade, passed, revision, publications: [previous] } = result;
    if (!Array.isArray(scores) || totalHundredths === null || grade === null || passed === null) {
      throw new Error("A complete result is required to create a publication.");
    }
    return this.db.academicResultPublication.create({
      data: {
        schoolId: this.schoolId, resultId: id, version: (previous?.version ?? 0) + 1, resultRevision: revision + 1,
        scores, totalHundredths, grade, passed, publishedAt,
      },
      select: { version: true },
    });
  }

  async listPublications(resultId: string, page: AcademicPage) {
    const where = { schoolId: this.schoolId, resultId };
    const records = await this.db.academicResultPublication.findMany({ where, ...pageWindow(page),
      orderBy: { version: "desc" }, select: publicationFields,
    });
    return { records, total: await this.db.academicResultPublication.count({ where }) };
  }

  publication(resultId: string, version: number) {
    return this.db.academicResultPublication.findUnique({
      where: { schoolId_resultId_version: { schoolId: this.schoolId, resultId, version } }, select: publicationFields,
    });
  }

  async results(page: AcademicPage, userId: string, schoolAdmin: boolean, status?: AcademicResultStatus, visibleIds?: string[], scope: QueueScope = {}) {
    const offering = new AcademicResultRepository(this.db, this.schoolId, this.termId).visibleOfferings(userId, schoolAdmin);
    const where = { schoolId: this.schoolId, termId: this.termId, ...(status ? { status } : {}), rules: { offering: {
      ...offering, ...(scope.classId ? { classId: scope.classId } : {}), ...(scope.subjectId ? { subjectId: scope.subjectId } : {}),
    } },
      ...(visibleIds ? { enrollmentId: { in: visibleIds } } : {}) };
    const records = await this.db.academicResult.findMany({
      where, ...pageWindow(page), orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      select: { ...academicResultFields, enrollment: { select: { student, endedAt: true } }, rules: { select: { offering: queueOffering } } },
    });
    return { records, total: await this.db.academicResult.count({ where }) };
  }

  async corrections(page: AcademicPage, userId: string, schoolAdmin: boolean, scope: QueueScope & {
    state?: "OPEN" | "EXPIRED" | "RESOLVED" | "ALL" | undefined;
    termActive: boolean;
    publicationExpired: boolean;
  }) {
    const offering = new AcademicResultRepository(this.db, this.schoolId, this.termId).visibleOfferings(userId, schoolAdmin);
    // The publication must match both sides of the correction target. Another
    // published subject on this enrollment must not affect this case.
    const allForState = scope.state === "OPEN" || scope.state === "EXPIRED";
    const where: Prisma.AcademicResultCorrectionWhereInput = {
      schoolId: this.schoolId, termId: this.termId,
      ...(scope.state === "ALL" ? {} : { closedAt: scope.state === "RESOLVED" ? { not: null } : null }),
      offering: { ...offering, ...(scope.classId ? { classId: scope.classId } : {}), ...(scope.subjectId ? { subjectId: scope.subjectId } : {}) },
    };
    const records = await this.db.academicResultCorrection.findMany({
      where, ...(allForState ? {} : pageWindow(page)), orderBy: [{ openedAt: "desc" }, { offeringId: "asc" }, { enrollmentId: "asc" }],
      select: { ...caseFields, closedAt: true, offering: queueOffering, enrollment: { select: {
        endedAt: true, student,
        results: { where: { publications: { some: {} } }, select: { offeringId: true } },
      } } },
    });
    if (allForState) {
      const filtered = records.filter(({ offeringId, enrollment }) => {
        const published = enrollment.results.some((result) => result.offeringId === offeringId);
        const expired = published ? scope.publicationExpired : !scope.termActive || enrollment.endedAt !== null;
        return expired === (scope.state === "EXPIRED");
      });
      const { skip, take } = pageWindow(page);
      return { records: filtered.slice(skip, skip + take), total: filtered.length };
    }
    return { records, total: await this.db.academicResultCorrection.count({ where }) };
  }

  correctionsFor(records: { offeringId: string; enrollmentId: string }[]) {
    if (!records.length) return Promise.resolve([]);
    return this.db.academicResultCorrection.findMany({
      where: { schoolId: this.schoolId, termId: this.termId, closedAt: null,
        OR: records.map(({ offeringId, enrollmentId }) => ({ offeringId, enrollmentId })) },
      select: caseFields,
    });
  }

  resultsFor(records: { offeringId: string; enrollmentId: string }[]) {
    if (!records.length) return Promise.resolve([]);
    return this.db.academicResult.findMany({
      where: { schoolId: this.schoolId, termId: this.termId,
        OR: records.map(({ offeringId, enrollmentId }) => ({ offeringId, enrollmentId })) },
      select: academicResultFields,
    });
  }
}
