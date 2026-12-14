import type { AcademicResultStatus } from "../../../generated/prisma/enums.js";
import type { Prisma } from "../../../generated/prisma/client.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { pageWindow, type AcademicPage } from "../academic.schema.js";
import { requireAcademicRecord } from "../academic-transaction.js";
import { academicScoresSchema } from "../grading/academic-grading.schema.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import { adminReportEnrollmentIds } from "./academic-report-state.js";
import type { ResultActor, ResultTarget } from "./academic-result-context.js";
import { AcademicResultLifecycleRepository } from "./academic-result-lifecycle.repository.js";
import type { ResultQueueQuery } from "./academic-result-lifecycle.schema.js";
import { resultClock } from "./academic-result-policy.js";
import { readableOffering } from "./academic-result.service.js";
import { academicResultView, resultCorrectionView } from "./academic-result-values.js";

function targetKey({ offeringId, enrollmentId }: { offeringId: string; enrollmentId: string }) {
  return `${offeringId}/${enrollmentId}`;
}

export function listResultEntryTerms(actor: ResultActor, page: AcademicPage) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const where: Prisma.AcademicTermWhereInput = {
      schoolId: actor.schoolId, status: { in: ["ACTIVE", "CLOSED"] },
      ...(actor.role === "TEACHER" ? { teachingAssignments: { some: {
        schoolId: actor.schoolId, endedAt: null, staff: { userId: actor.userId },
      } } } : {}),
    };
    const records = await db.academicTerm.findMany({
      where, ...pageWindow(page), orderBy: [{ status: "asc" }, { startsOn: "desc" }, { id: "asc" }],
      select: { id: true, name: true, status: true, startsOn: true, endsOn: true, academicSessionId: true, teacherEntryClosesAt: true, resultCorrectionsCloseAt: true },
    });
    return { records: records.map((term) => ({ ...term, startsOn: term.startsOn.toISOString().slice(0, 10),
      endsOn: term.endsOn.toISOString().slice(0, 10) })), total: await db.academicTerm.count({ where }) };
  }, "RepeatableRead");
}

type QueueScope = Pick<ResultQueueQuery, "classId" | "subjectId">;

export function listAcademicResultQueue(actor: ResultActor, termId: string, page: AcademicPage, status?: AcademicResultStatus, scope: QueueScope = {}) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const term = requireAcademicRecord(await new AcademicPeriodRepository(db, actor.schoolId).term(termId));
    const lifecycle = new AcademicResultLifecycleRepository(db, actor.schoolId, termId);
    const admin = actor.role === "SCHOOL_ADMIN";
    const visible = admin ? await adminReportEnrollmentIds(db, actor.schoolId, termId, scope.classId) : undefined;
    const { records, total } = await lifecycle.results(page, actor.userId, admin, status, visible, scope);
    const cases = await lifecycle.correctionsFor(records);
    const byTarget = new Map(cases.map((correction) => [targetKey(correction), correction]));
    const now = await resultClock(db);
    return { total, records: records.map(({ enrollment, rules: { offering }, ...result }) => ({
      ...academicResultView(result), offering, student: enrollment.student, enrollmentEnded: enrollment.endedAt !== null,
      correction: resultCorrectionView(byTarget.get(targetKey(result)) ?? null,
        result.publications.length ? term.resultCorrectionsCloseAt : null, now),
    })) };
  }, "RepeatableRead");
}

export function listAcademicCorrectionQueue(actor: ResultActor, termId: string, page: AcademicPage, scope: QueueScope & Pick<ResultQueueQuery, "correctionState"> = {}) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const term = requireAcademicRecord(await new AcademicPeriodRepository(db, actor.schoolId).term(termId));
    const lifecycle = new AcademicResultLifecycleRepository(db, actor.schoolId, termId);
    const admin = actor.role === "SCHOOL_ADMIN";
    const now = await resultClock(db);
    const publicationExpired = !term.resultCorrectionsCloseAt || now >= term.resultCorrectionsCloseAt;
    const { records, total } = await lifecycle.corrections(page, actor.userId, admin, {
      ...scope, state: scope.correctionState, termActive: term.status === "ACTIVE", publicationExpired,
    });
    const visible = admin ? new Set(await adminReportEnrollmentIds(db, actor.schoolId, termId, scope.classId)) : null;
    const results = await lifecycle.resultsFor(records);
    const byTarget = new Map(results.map((result) => [targetKey(result), result]));
    return { total, records: records.map(({ enrollment, offering, offeringId, enrollmentId, studentId, closedAt, ...correction }) => {
      const result = byTarget.get(targetKey({ offeringId, enrollmentId }));
      const officialPublication = result?.publications[0] ?? null;
      const expired = officialPublication ? publicationExpired : term.status !== "ACTIVE" || enrollment.endedAt !== null;
      return { offeringId, enrollmentId, studentId, student: enrollment.student, offering, enrollmentEnded: enrollment.endedAt !== null,
        officialPublication, result: result && (!visible || visible.has(enrollmentId)) ? academicResultView(result) : null,
        correction: { ...resultCorrectionView(correction, officialPublication ? term.resultCorrectionsCloseAt : null, now)!,
          expired: !closedAt && expired, closedAt, state: closedAt ? "RESOLVED" as const : expired ? "EXPIRED" as const : "OPEN" as const },
      };
    }) };
  }, "RepeatableRead");
}

export function listAcademicResultPublications(actor: ResultActor, { termId, offeringId, enrollmentId }: ResultTarget, page: AcademicPage) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const { repository, offering } = await readableOffering(db, actor, termId, offeringId);
    requireAcademicRecord(await repository.enrollment(offering.classId, enrollmentId));
    const result = requireAcademicRecord(await repository.result(offeringId, enrollmentId));
    const { records, total } = await new AcademicResultLifecycleRepository(db, actor.schoolId, termId).listPublications(result.id, page);
    return { total, records: records.map(publicationView) };
  }, "RepeatableRead");
}

function publicationView({ scores, totalHundredths, ...version }:
  NonNullable<Awaited<ReturnType<AcademicResultLifecycleRepository["publication"]>>>) {
  return { ...version, scores: academicScoresSchema.parse(scores), total: totalHundredths / 100 };
}

export function readAcademicResultPublication(actor: ResultActor, { termId, offeringId, enrollmentId }: ResultTarget, version: number) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const { repository, offering } = await readableOffering(db, actor, termId, offeringId);
    requireAcademicRecord(await repository.enrollment(offering.classId, enrollmentId));
    const result = requireAcademicRecord(await repository.result(offeringId, enrollmentId));
    const record = requireAcademicRecord(await new AcademicResultLifecycleRepository(db, actor.schoolId, termId).publication(result.id, version));
    return publicationView(record);
  }, "RepeatableRead");
}
