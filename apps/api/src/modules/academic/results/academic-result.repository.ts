import type { Prisma } from "../../../generated/prisma/client.js";
import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { pageWindow, type AcademicPage } from "../academic.schema.js";
import type { resolveAcademicGrading } from "../grading/academic-grading.service.js";

export const academicResultFields = {
  id: true, offeringId: true, enrollmentId: true, studentId: true, scores: true,
  totalHundredths: true, grade: true, passed: true, revision: true, updatedAt: true,
  status: true, classReviewRequired: true, classSignedOffAt: true,
  publications: {
    orderBy: { version: "desc" }, take: 1,
    select: { version: true, resultRevision: true, publishedAt: true },
  },
} as const;

const latestPublishedScores = {
  orderBy: { version: "desc" }, take: 1, select: { scores: true },
} as const;

const offeringFields = {
  id: true, termId: true, classId: true, subjectId: true, optional: true,
  classroom: { select: { name: true } }, subject: { select: { name: true } },
} as const;

function assignmentView(offering: Omit<Prisma.AcademicSubjectOfferingGetPayload<{
  select: typeof offeringFields;
}>, "classroom"> & { assignments: { id: string }[]; classroom: { name: string; teachingAssignments: { id: string }[] } }) {
  const { assignments, classroom: { teachingAssignments, ...classroom }, ...fields } = offering;
  return { ...fields, classroom, assignments: { subjectTeacher: assignments.length > 0, classTeacher: teachingAssignments.length > 0 } };
}

interface ResultValues {
  scores: Prisma.InputJsonValue;
  totalHundredths: number | null;
  grade: string | null;
  passed: boolean | null;
}

export class AcademicResultRepository {
  constructor(private readonly db: TenantTransaction, private readonly schoolId: string, private readonly termId: string) {}

  offering(id: string) {
    return this.db.academicSubjectOffering.findFirst({
      where: { schoolId: this.schoolId, termId: this.termId, id }, select: offeringFields,
    });
  }

  async listOfferings(page: AcademicPage, userId: string, schoolAdmin: boolean) {
    const where = this.visibleOfferings(userId, schoolAdmin);
    const records = await this.db.academicSubjectOffering.findMany({ where, ...pageWindow(page),
      orderBy: [{ classroom: { name: "asc" } }, { subject: { name: "asc" } }, { id: "asc" }], select: this.offeringSelection(userId),
    });
    return { records: records.map(assignmentView), total: await this.db.academicSubjectOffering.count({ where }) };
  }

  async assignedOffering(id: string, userId: string) {
    const record = await this.db.academicSubjectOffering.findFirst({
      where: { schoolId: this.schoolId, termId: this.termId, id }, select: this.offeringSelection(userId),
    });
    return record && assignmentView(record);
  }

  private offeringSelection(userId: string) {
    const current = { schoolId: this.schoolId, termId: this.termId, endedAt: null, staff: { userId } };
    return {
      ...offeringFields,
      assignments: { where: current, select: { id: true }, take: 1 },
      classroom: { select: { name: true, teachingAssignments: {
        where: { ...current, subjectOfferingId: null }, select: { id: true }, take: 1,
      } } },
    } as const;
  }

  visibleOfferings(userId: string, schoolAdmin: boolean): Prisma.AcademicSubjectOfferingWhereInput {
    const current = { schoolId: this.schoolId, termId: this.termId, endedAt: null, staff: { userId } };
    return {
      schoolId: this.schoolId, termId: this.termId,
      ...(schoolAdmin ? {} : { OR: [
        { assignments: { some: current } },
        { classroom: { teachingAssignments: { some: { ...current, subjectOfferingId: null } } } },
      ] }),
    };
  }

  subjectAssignment(userId: string, offeringId: string) {
    return this.db.academicTeachingAssignment.findFirst({ where: {
      schoolId: this.schoolId, termId: this.termId, subjectOfferingId: offeringId, endedAt: null, staff: { userId },
    }, select: { id: true } });
  }

  classAssignment(userId: string, classId: string) {
    return this.db.academicTeachingAssignment.findFirst({ where: {
      schoolId: this.schoolId, termId: this.termId, classId, subjectOfferingId: null, endedAt: null, staff: { userId },
    }, select: { id: true } });
  }

  enrollment(classId: string, id: string) {
    return this.db.academicEnrollment.findFirst({ where: { schoolId: this.schoolId, termId: this.termId, classId, id },
      select: { id: true, studentId: true, classId: true, endedAt: true },
    });
  }

  async roster(offeringId: string, classId: string, page: AcademicPage, enrollmentId?: string, excluded = false, visibleIds?: string[]) {
    const participation = { offeringId, schoolId: this.schoolId };
    const where = { schoolId: this.schoolId, termId: this.termId, classId, endedAt: null,
      id: { ...(enrollmentId ? { equals: enrollmentId } : {}), ...(visibleIds ? { in: visibleIds } : {}) },
      offeringExclusions: excluded ? { some: participation } : { none: participation } };
    const records = await this.db.academicEnrollment.findMany({ where, ...pageWindow(page),
      orderBy: [{ student: { lastName: "asc" } }, { student: { firstName: "asc" } }, { id: "asc" }], select: {
        id: true,
        student: { select: { id: true, firstName: true, middleName: true, lastName: true, admissionNumber: true,
          creditActivations: { where: { schoolId: this.schoolId, termId: this.termId }, select: { studentId: true } },
        } },
        results: { where: { schoolId: this.schoolId, offeringId }, select: academicResultFields },
      },
    });
    return { records, total: await this.db.academicEnrollment.count({ where }) };
  }

  result(offeringId: string, enrollmentId: string) {
    return this.db.academicResult.findUnique({
      where: this.resultKey(offeringId, enrollmentId), select: academicResultFields,
    });
  }

  private resultKey(offeringId: string, enrollmentId: string) {
    return { schoolId_offeringId_enrollmentId: { schoolId: this.schoolId, offeringId, enrollmentId } };
  }

  async pinRules(classId: string, rules: Awaited<ReturnType<typeof resolveAcademicGrading>>) {
    const scope = { offeringId: rules.offeringId, schoolId: this.schoolId, termId: this.termId, classId };
    const pinned = await this.db.academicOfferingGrading.findFirst({ where: scope, select: { offeringId: true } });
    if (pinned) return;
    await this.db.academicOfferingGrading.create({
      data: { ...scope, assessmentSchemeId: rules.assessment.id, gradingSchemeId: rules.grading.id,
        assessmentSource: rules.assessment.source, gradingSource: rules.grading.source },
      select: { offeringId: true },
    });
  }

  destinationOffering(classId: string, subjectId: string) {
    return this.db.academicSubjectOffering.findFirst({
      where: { schoolId: this.schoolId, termId: this.termId, classId, subjectId }, select: offeringFields,
    });
  }

  create(offeringId: string, enrollment: { id: string; classId: string; studentId: string }, values: ResultValues) {
    return this.db.academicResult.create({ data: { schoolId: this.schoolId, termId: this.termId, offeringId,
      enrollmentId: enrollment.id, classId: enrollment.classId, studentId: enrollment.studentId, ...values }, select: academicResultFields,
    });
  }

  edit(offeringId: string, enrollmentId: string, values: ResultValues, returnToReview: boolean) {
    return this.db.academicResult.update({
      where: this.resultKey(offeringId, enrollmentId),
      data: {
        ...values, revision: { increment: 1 },
        ...(returnToReview ? { status: "SUBMITTED", classSignedOffAt: null } : {}),
      },
      select: academicResultFields,
    });
  }

  transition(
    offeringId: string, enrollmentId: string,
    values: Pick<Prisma.AcademicResultUncheckedUpdateInput, "status" | "classReviewRequired" | "classSignedOffAt">,
  ) {
    return this.db.academicResult.update({
      where: this.resultKey(offeringId, enrollmentId),
      data: { ...values, revision: { increment: 1 } }, select: academicResultFields,
    });
  }

  previousResults(enrollmentId: string) {
    return this.db.academicResult.findMany({ where: { schoolId: this.schoolId, termId: this.termId, enrollmentId },
      orderBy: { offeringId: "asc" }, select: {
      id: true, scores: true, publications: latestPublishedScores,
      rules: { select: { offering: { select: { subjectId: true } }, assessment: { select: { definition: true } } } },
    } });
  }
}
