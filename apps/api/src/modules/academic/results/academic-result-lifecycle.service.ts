import { ConflictError, ForbiddenError } from "../../../shared/errors/http-errors.js";
import { auditAcademicAction } from "../academic-audit.js";
import { requireAcademicRecord } from "../academic-transaction.js";
import { requireSubjectTeacher, withResultMutation, type ResultActor, type ResultTarget } from "./academic-result-context.js";
import { regularEntryOpen, requireResultEntryWindow, requireResultRevision, requireResultWorkflowWindow } from "./academic-result-policy.js";
import { classReviewRequired } from "./academic-result-settings.js";
import { academicResultView, resultCorrectionView } from "./academic-result-values.js";

export const resultLifecycleActions = ["submit", "sign-off", "approve", "publish"] as const;
type LifecycleAction = typeof resultLifecycleActions[number];

export function transitionAcademicResult(actor: ResultActor, target: ResultTarget, action: LifecycleAction, revision: number) {
  return withResultMutation(actor, target, async (context) => {
    const { db, term, periods, offering, enrollment, repository, lifecycle, now, scope, correction } = context;
    if (action === "submit") await requireSubjectTeacher(actor, context);
    else if (action === "sign-off") {
      if (!await repository.classAssignment(actor.userId, offering.classId)) throw new ForbiddenError();
    } else if (actor.role !== "SCHOOL_ADMIN") throw new ForbiddenError();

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
      case "sign-off":
        if (current.status !== "SUBMITTED" || !current.classReviewRequired || current.classSignedOffAt) {
          throw new ConflictError({ message: "This result is not awaiting class-teacher sign-off." });
        }
        updated = await repository.transition(offering.id, enrollment.id, { classSignedOffAt: now });
        break;
      case "approve":
        if (current.status !== "SUBMITTED" || (current.classReviewRequired && !current.classSignedOffAt)) {
          throw new ConflictError({ message: "Submit the result and complete any required class-teacher sign-off before approval." });
        }
        updated = await repository.transition(offering.id, enrollment.id, { status: "APPROVED" });
        break;
      case "publish": {
        if (current.status !== "APPROVED" || (!scope.published && regularEntryOpen(term, now))) {
          throw new ConflictError({ message: "Publication requires an approved result and a closed teacher entry window." });
        }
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
    const event = ({ submit: "submitted", "sign-off": "signed_off", approve: "approved", publish: "published" } as const)[action];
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
    requireResultWorkflowWindow(term, { ...scope, correctionOpen: true }, now);
    const needsDraft = !current || current.status === "DRAFT";
    if (needsDraft && (scope.correctionOpen || regularEntryOpen(term, now))) {
      throw new ConflictError({ message: "This draft already has an entry window available." });
    }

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
      result: updated ? academicResultView(updated) : null,
      correction: resultCorrectionView(correction, scope.published ? term.resultCorrectionsCloseAt : null, now),
    };
  });
}
