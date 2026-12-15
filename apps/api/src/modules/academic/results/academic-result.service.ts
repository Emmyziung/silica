import { withTenantTransaction, type TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../../shared/errors/http-errors.js";
import { auditAcademicAction } from "../academic-audit.js";
import type { AcademicPage } from "../academic.schema.js";
import { requireAcademicRecord } from "../academic-transaction.js";
import { AcademicCreditRepository } from "../credits/academic-credit.repository.js";
import { academicScoresSchema } from "../grading/academic-grading.schema.js";
import { resolveAcademicGrading } from "../grading/academic-grading.service.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import { adminCanReadCurrentMarks, adminReportEnrollmentIds } from "./academic-report-state.js";
import { requireSubjectTeacher, resultMutationInTransaction, withResultMutation, type ResultActor, type ResultMutation, type ResultTarget } from "./academic-result-context.js";
import { AcademicResultLifecycleRepository } from "./academic-result-lifecycle.repository.js";
import { requireResultEntryWindow, requireResultRevision } from "./academic-result-policy.js";
import { AcademicResultRepository } from "./academic-result.repository.js";
import type { AcademicResultWrite } from "./academic-result.schema.js";
import { academicResultView, calculateDraftValues, changedAcademicScores, resultCorrectionView } from "./academic-result-values.js";

export async function readableOffering(db: TenantTransaction, actor: ResultActor, termId: string, offeringId: string) {
  const repository = new AcademicResultRepository(db, actor.schoolId, termId);
  const offering = requireAcademicRecord(await repository.offering(offeringId));
  if (actor.role !== "SCHOOL_ADMIN" &&
    !await repository.subjectAssignment(actor.userId, offeringId) &&
    !await repository.classAssignment(actor.userId, offering.classId)) {
    throw new ForbiddenError({ message: "You are not assigned to this offering or class." });
  }
  return { repository, offering };
}

export function listAcademicResultOfferings(actor: ResultActor, termId: string, page: AcademicPage) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    requireAcademicRecord(await new AcademicPeriodRepository(db, actor.schoolId).term(termId));
    return new AcademicResultRepository(db, actor.schoolId, termId).listOfferings(page, actor.userId, actor.role === "SCHOOL_ADMIN");
  }, "RepeatableRead");
}

export function getAcademicResultOffering(actor: ResultActor, termId: string, offeringId: string) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const repository = new AcademicResultRepository(db, actor.schoolId, termId);
    const offering = requireAcademicRecord(await repository.assignedOffering(offeringId, actor.userId));
    if (actor.role !== "SCHOOL_ADMIN" && !offering.assignments.subjectTeacher && !offering.assignments.classTeacher) {
      throw new ForbiddenError({ message: "You are not assigned to this offering or class." });
    }
    return offering;
  });
}

export function academicResultRoster(actor: ResultActor, termId: string, offeringId: string, page: AcademicPage, enrollmentId?: string, excluded = false) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const { repository, offering } = await readableOffering(db, actor, termId, offeringId);
    const visible = actor.role === "SCHOOL_ADMIN" && !excluded
      ? await adminReportEnrollmentIds(db, actor.schoolId, termId, offering.classId) : undefined;
    const { records, total } = await repository.roster(offeringId, offering.classId, page, enrollmentId, excluded, visible);
    const term = requireAcademicRecord(await new AcademicPeriodRepository(db, actor.schoolId).term(termId));
    const lifecycle = new AcademicResultLifecycleRepository(db, actor.schoolId, termId);
    const cases = await lifecycle.correctionsFor(records.map(({ id }) => ({ offeringId, enrollmentId: id })));
    const byEnrollment = new Map(cases.map((correction) => [correction.enrollmentId, correction]));
    const now = new Date();
    return {
      total, records: records.map(({ id, student, results: [result] }) => {
        const { creditActivations, ...studentDetails } = student;
        return { enrollmentId: id, student: studentDetails, creditCovered: creditActivations.length > 0,
          result: result ? academicResultView(result) : null,
          correction: resultCorrectionView(byEnrollment.get(id) ?? null, result?.publications.length ? term.resultCorrectionsCloseAt : null, now),
        };
      }),
    };
  }, "RepeatableRead");
}

export function academicResultRules(actor: ResultActor, termId: string, offeringId: string) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const { offering } = await readableOffering(db, actor, termId, offeringId);
    return resolveAcademicGrading(db, actor.schoolId, termId, offering);
  });
}

export function getAcademicResult(actor: ResultActor, termId: string, offeringId: string, enrollmentId: string) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const { repository, offering } = await readableOffering(db, actor, termId, offeringId);
    requireAcademicRecord(await repository.enrollment(offering.classId, enrollmentId));
    const result = requireAcademicRecord(await repository.result(offeringId, enrollmentId));
    if (actor.role === "SCHOOL_ADMIN" && result.status !== "PUBLISHED" &&
      !await adminCanReadCurrentMarks(db, actor.schoolId, termId, { classId: offering.classId, enrollmentId })) throw new NotFoundError();
    const term = requireAcademicRecord(await new AcademicPeriodRepository(db, actor.schoolId).term(termId));
    const correction = await new AcademicResultLifecycleRepository(db, actor.schoolId, termId).correction(offeringId, enrollmentId);
    return { ...academicResultView(result), correction: resultCorrectionView(correction,
      result.publications.length ? term.resultCorrectionsCloseAt : null, new Date()) };
  }, "RepeatableRead");
}

async function prepareAcademicDraft(actor: ResultActor, context: ResultMutation, input: AcademicResultWrite) {
  const { db, term, offering, enrollment, current, scope, correction, now } = context;
  await requireSubjectTeacher(actor, context);
  requireResultEntryWindow(term, scope, current?.status ?? "DRAFT", now);
  const credits = new AcademicCreditRepository(db, actor.schoolId, term.id);
  if (!await credits.activation(enrollment.studentId)) {
    throw new ConflictError({ code: "ACADEMIC_CREDIT_REQUIRED", message: "Activate a student credit for this term before entering scores." });
  }
  requireResultRevision(current, input.revision);
  if (!current && input.scores.length === 0) throw new BadRequestError({ message: "Enter at least one score to create a result." });

  const rules = await resolveAcademicGrading(db, actor.schoolId, term.id, offering);
  const values = calculateDraftValues(rules, input.scores);
  const marks = changedAcademicScores(current ? academicScoresSchema.parse(current.scores) : [], input.scores);
  const correctionView = resultCorrectionView(correction, scope.published ? term.resultCorrectionsCloseAt : null, now);
  const inReview = current !== null && current.status !== "DRAFT";
  if (inReview && values.totalHundredths === null) throw new BadRequestError({ message: "A result under review must keep all required scores." });
  return { rules, values, marks, correctionView, inReview, credits };
}

async function persistAcademicDraft(actor: ResultActor, context: ResultMutation, prepared: Awaited<ReturnType<typeof prepareAcademicDraft>>) {
  const { db, term, repository, offering, enrollment, current } = context;
  const { rules, values, marks, correctionView, inReview, credits } = prepared;
  if (current && marks.length === 0) return { ...academicResultView(current), correction: correctionView };

  await repository.pinRules(offering.classId, rules);
  await credits.markUsed(enrollment.studentId);
  const result = current ? await repository.edit(offering.id, enrollment.id, values, inReview) :
    await repository.create(offering.id, enrollment, values);
  await auditAcademicAction(db, actor, "academic.result_saved", "RESULT", result.id, {
    termId: term.id, offeringId: offering.id, enrollmentId: enrollment.id, studentId: enrollment.studentId,
    before: current ? { status: current.status, revision: current.revision } : null,
    after: { status: result.status, revision: result.revision }, marks,
  });
  return { ...academicResultView(result), correction: correctionView };
}

export function saveAcademicResult(actor: ResultActor, target: ResultTarget, input: AcademicResultWrite) {
  return withResultMutation(actor, target, async (context) =>
    persistAcademicDraft(actor, context, await prepareAcademicDraft(actor, context, input)));
}

export function importAcademicDraft(db: TenantTransaction, actor: ResultActor, target: ResultTarget, input: AcademicResultWrite, preview: boolean) {
  return resultMutationInTransaction(db, actor, target, async (context) => {
    if (new Set(input.scores.map(({ componentKey }) => componentKey)).size !== input.scores.length) {
      throw new BadRequestError({ message: "Each assessment can appear once." });
    }
    // An omitted spreadsheet cell leaves the existing score in place.
    const merged = new Map((context.current ? academicScoresSchema.parse(context.current.scores) : [])
      .map(({ componentKey, score }) => [componentKey, score]));
    for (const { componentKey, score } of input.scores) merged.set(componentKey, score);
    const prepared = await prepareAcademicDraft(actor, context, {
      revision: input.revision,
      scores: Array.from(merged, ([componentKey, score]) => ({ componentKey, score })),
    });
    if (context.current && context.current.status !== "DRAFT") {
      throw new ConflictError({ message: "Import marks into an editable draft." });
    }
    if (!preview) await persistAcademicDraft(actor, context, prepared);
  }, { preview });
}
