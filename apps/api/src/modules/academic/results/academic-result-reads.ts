import type { AcademicResultStatus } from "../../../generated/prisma/enums.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import type { AcademicPage } from "../academic.schema.js";
import { requireAcademicRecord } from "../academic-transaction.js";
import { academicScoresSchema } from "../grading/academic-grading.schema.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import { adminReportEnrollmentIds } from "./academic-report-state.js";
import type { ResultActor, ResultTarget } from "./academic-result-context.js";
import { AcademicResultLifecycleRepository } from "./academic-result-lifecycle.repository.js";
import { readableOffering } from "./academic-result.service.js";
import { academicResultView, resultCorrectionView } from "./academic-result-values.js";

function targetKey({ offeringId, enrollmentId }: { offeringId: string; enrollmentId: string }) {
  return `${offeringId}/${enrollmentId}`;
}

export function listAcademicResultQueue(actor: ResultActor, termId: string, page: AcademicPage, status?: AcademicResultStatus) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const term = requireAcademicRecord(await new AcademicPeriodRepository(db, actor.schoolId).term(termId));
    const lifecycle = new AcademicResultLifecycleRepository(db, actor.schoolId, termId);
    const admin = actor.role === "SCHOOL_ADMIN";
    const visible = admin ? await adminReportEnrollmentIds(db, actor.schoolId, termId) : undefined;
    const { records, total } = await lifecycle.results(page, actor.userId, admin, status, visible);
    const cases = await lifecycle.correctionsFor(records);
    const byTarget = new Map(cases.map((correction) => [targetKey(correction), correction]));
    const now = new Date();
    return { total, records: records.map((result) => ({
      ...academicResultView(result), correction: resultCorrectionView(byTarget.get(targetKey(result)) ?? null,
        result.publications.length ? term.resultCorrectionsCloseAt : null, now),
    })) };
  }, "RepeatableRead");
}

export function listAcademicCorrectionQueue(actor: ResultActor, termId: string, page: AcademicPage) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const term = requireAcademicRecord(await new AcademicPeriodRepository(db, actor.schoolId).term(termId));
    const lifecycle = new AcademicResultLifecycleRepository(db, actor.schoolId, termId);
    const admin = actor.role === "SCHOOL_ADMIN";
    const { records, total } = await lifecycle.corrections(page, actor.userId, admin);
    const visible = admin ? new Set(await adminReportEnrollmentIds(db, actor.schoolId, termId)) : null;
    const results = await lifecycle.resultsFor(records);
    const byTarget = new Map(results.map((result) => [targetKey(result), result]));
    const now = new Date();
    return { total, records: records.map(({ enrollment, offeringId, enrollmentId, studentId, ...correction }) => {
      const result = !visible || visible.has(enrollmentId) ? byTarget.get(targetKey({ offeringId, enrollmentId })) : undefined;
      return { offeringId, enrollmentId, studentId, enrollmentEnded: enrollment.endedAt !== null,
        result: result ? academicResultView(result) : null,
        correction: resultCorrectionView(correction, result?.publications.length ? term.resultCorrectionsCloseAt : null, now),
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
    return { total, records: records.map(({ scores, totalHundredths, ...version }) => ({
      ...version, scores: academicScoresSchema.parse(scores), total: totalHundredths / 100,
    })) };
  }, "RepeatableRead");
}
