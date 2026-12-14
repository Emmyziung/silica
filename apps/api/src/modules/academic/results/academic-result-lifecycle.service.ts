import { ConflictError, ForbiddenError } from "../../../shared/errors/http-errors.js";
import { auditAcademicAction } from "../academic-audit.js";
import { requireAcademicRecord } from "../academic-transaction.js";
import { adminCanReadCurrentMarks, loadAcademicReports } from "./academic-report-state.js";
import { requireSubjectTeacher, withResultMutation, type ResultActor, type ResultTarget } from "./academic-result-context.js";
import { regularEntryOpen, requireResultEntryWindow, requireResultRevision, requireResultWorkflowWindow } from "./academic-result-policy.js";
import { classReviewRequired } from "./academic-result-settings.js";
import { academicResultView, resultCorrectionView } from "./academic-result-values.js";

export const resultLifecycleActions = ["submit", "publish"] as const;
type LifecycleAction = typeof resultLifecycleActions[number];

export function requireCorrectionAvailable(term: Parameters<typeof requireResultWorkflowWindow>[0],
  scope: Parameters<typeof requireResultWorkflowWindow>[1], needsDraft: boolean, visible: boolean, now: Date,
) {
  requireResultWorkflowWindow(term, { ...scope, correctionOpen: true }, now);
  if (!needsDraft && !visible) throw new ConflictError({ message: "Review the submitted student report before returning marks for correction." });
  if (needsDraft && (scope.correctionOpen || regularEntryOpen(term, now))) {
    throw new ConflictError({ message: "This draft already has an entry window available." });
  }
}

export function transitionAcademicResult(actor: ResultActor, target: ResultTarget, action: LifecycleAction, revision: number) {
  return withResultMutation(actor, target, async (context) => {
    const { db, term, periods, offering, enrollment, repository, lifecycle, now, scope, correction } = context;
    if (action === "submit") await requireSubjectTeacher(actor, context);
    else if (actor.role !== "SCHOOL_ADMIN") throw new ForbiddenError();

    const current = requireAcademicRecord(context.current);
    requireResultRevision(current, revision);
    requireResultWorkflowWindow(term, scope, now);
    let deadline = term.resultCorrectionsCloseAt;
    let publicationVersion: number | null = null;
    let updated;

    switch (action) {
      case "submit":
        if (current.status !== "DRAFT" || current.totalHundredths === null) {
          throw new ConflictError({ message: "Only a complete draft can be submitted." });
        }
        requireResultEntryWindow(term, scope, current.status, now);
        updated = await repository.transition(offering.id, enrollment.id,
          { status: "SUBMITTED", classReviewRequired: await classReviewRequired(db, actor.schoolId) });
        break;
      case "publish": {
        if (current.status !== "APPROVED" || (!scope.published && regularEntryOpen(term, now))) {
          throw new ConflictError({ message: "Publication requires an approved result and a closed teacher entry window." });
        }
        const [report] = await loadAcademicReports(db, actor.schoolId, term.id, { classId: offering.classId, enrollmentId: enrollment.id });
        if (report?.status !== "APPROVED") throw new ConflictError({ message: "Approve the complete student report before publishing." });
        if (!deadline) {
          deadline = await periods.nextTermCorrectionDeadline(term.endsOn);
          if (!deadline) throw new ConflictError({ message: "Schedule the next academic term before publishing results." });
          await periods.updateTerm(term.id, { resultCorrectionsCloseAt: deadline });
        }
        const publication = await lifecycle.appendPublication(current, now);
        publicationVersion = publication.version;
        await lifecycle.closeCorrection(offering.id, enrollment.id, now);
        updated = await repository.transition(offering.id, enrollment.id, { status: "PUBLISHED" });
        break;
      }
    }
    const event = action === "submit" ? "submitted" : "published";
    await auditAcademicAction(db, actor, `academic.result_${event}`, "RESULT", updated.id, {
      termId: term.id, offeringId: offering.id, enrollmentId: enrollment.id,
      before: { status: current.status, revision: current.revision, classReviewRequired: current.classReviewRequired,
        classSignedOffAt: current.classSignedOffAt?.toISOString() ?? null, publicationVersion: current.publications[0]?.version ?? null },
      after: { status: updated.status, revision: updated.revision, classReviewRequired: updated.classReviewRequired,
        classSignedOffAt: updated.classSignedOffAt?.toISOString() ?? null, publicationVersion: publicationVersion ?? updated.publications[0]?.version ?? null },
    });
    return { ...academicResultView(updated), correction: action === "publish" ? null : resultCorrectionView(correction, scope.published ? deadline : null, now) };
  });
}

export function requestAcademicResultCorrection(actor: ResultActor, target: ResultTarget, revision: number, reason: string) {
  if (actor.role !== "SCHOOL_ADMIN") throw new ForbiddenError();
  return withResultMutation(actor, target, async (context) => {
    const { db, term, repository, lifecycle, offering, enrollment, current, scope, now } = context;
    requireResultRevision(current, revision);
    const needsDraft = !current || current.status === "DRAFT";
    const visible = scope.published || (!needsDraft &&
      await adminCanReadCurrentMarks(db, actor.schoolId, term.id, { classId: offering.classId, enrollmentId: enrollment.id }));
    requireCorrectionAvailable(term, scope, needsDraft, visible, now);

    const correction = await lifecycle.openCorrection(offering.id, enrollment, reason, now);
    const updated = current
      ? await repository.transition(offering.id, enrollment.id, { status: "DRAFT", classReviewRequired: null, classSignedOffAt: null })
      : null;
    await auditAcademicAction(db, actor, "academic.result_correction_requested",
      updated ? "RESULT" : "ENROLLMENT", updated?.id ?? enrollment.id, {
      termId: term.id, offeringId: offering.id, enrollmentId: enrollment.id, studentId: enrollment.studentId,
      before: current ? { status: current.status, revision: current.revision } : null,
      after: { status: "DRAFT", revision: updated?.revision ?? 0, openedAt: correction.openedAt.toISOString() }, reason,
    });
    return {
      offeringId: offering.id, enrollmentId: enrollment.id, revision: updated?.revision ?? 0,
      result: updated && visible ? academicResultView(updated) : null,
      correction: resultCorrectionView(correction, scope.published ? term.resultCorrectionsCloseAt : null, now),
    };
  });
}
