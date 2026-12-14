import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError, NotFoundError } from "../../../shared/errors/http-errors.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import { adminCanReadCurrentMarks, loadAcademicReports } from "./academic-report-state.js";
import type { ResultActor, ResultTarget } from "./academic-result-context.js";
import { AcademicResultLifecycleRepository } from "./academic-result-lifecycle.repository.js";
import { requireCorrectionAvailable } from "./academic-result-lifecycle.service.js";
import { regularEntryOpen, requireResultEntryWindow, requireResultWorkflowWindow, resultClock } from "./academic-result-policy.js";
import { readableOffering } from "./academic-result.service.js";
import { academicResultView, resultCorrectionView } from "./academic-result-values.js";

function blocker(check: () => void) {
  try {
    check();
    return null;
  } catch (error) {
    if (error instanceof ConflictError) return error.message;
    throw error;
  }
}

export function readResultWorkspace(actor: ResultActor, { termId, offeringId, enrollmentId }: ResultTarget) {
  const { schoolId } = actor;
  return withTenantTransaction(schoolId, async (db) => {
    const { repository, offering: catalog } = await readableOffering(db, actor, termId, offeringId);
    const periods = new AcademicPeriodRepository(db, schoolId);
    const lifecycle = new AcademicResultLifecycleRepository(db, schoolId, termId);
    const [term, offering, enrollment, current, correction] = await Promise.all([
      periods.term(termId),
      repository.assignedOffering(offeringId, actor.userId),
      db.academicEnrollment.findFirst({ where: { schoolId, termId, classId: catalog.classId, id: enrollmentId }, select: {
        student: { select: { id: true, firstName: true, middleName: true, lastName: true, admissionNumber: true,
          creditActivations: { where: { schoolId, termId }, select: { studentId: true } },
        } },
        endedAt: true, offeringExclusions: { where: { schoolId, offeringId }, select: { offeringId: true } },
      } }),
      repository.result(offeringId, enrollmentId),
      lifecycle.correction(offeringId, enrollmentId),
    ]);
    if (!term || !offering || !enrollment || enrollment.offeringExclusions.length) throw new NotFoundError();
    const officialPublication = current?.publications[0] ?? null;
    const admin = actor.role === "SCHOOL_ADMIN";
    const reviewScope = { classId: catalog.classId, enrollmentId };
    const canRead = !admin || Boolean(current && await adminCanReadCurrentMarks(db, schoolId, termId, reviewScope));
    const scope = { published: Boolean(officialPublication), correctionOpen: Boolean(correction), enrollmentEnded: Boolean(enrollment.endedAt) };
    const now = await resultClock(db);
    const { creditActivations, ...student } = enrollment.student;
    const creditCovered = creditActivations.length > 0;
    const status = current?.status ?? "DRAFT";
    const entryBlocker = offering.assignments.subjectTeacher ? blocker(() => requireResultEntryWindow(term, scope, status, now)) : null;
    const correctionBlocker = admin ? blocker(() =>
      requireCorrectionAvailable(term, scope, status === "DRAFT", scope.published || canRead, now)) : null;
    const canPublish = admin && canRead && current?.status === "APPROVED";
    const [report] = canPublish ? await loadAcademicReports(db, schoolId, termId, reviewScope) : [];
    let publicationBlocker: string | null = null;
    let needsNextTerm = false;
    if (canPublish) {
      publicationBlocker = blocker(() => requireResultWorkflowWindow(term, scope, now));
      if (!publicationBlocker && !scope.published && regularEntryOpen(term, now)) {
        publicationBlocker = "Publication opens after the teacher entry cutoff.";
      }
      if (!publicationBlocker && report?.status !== "APPROVED") {
        publicationBlocker = "Approve the complete student report before publishing.";
      }
      if (!publicationBlocker && !term.resultCorrectionsCloseAt && !await periods.nextTermCorrectionDeadline(term.endsOn)) {
        needsNextTerm = true;
        publicationBlocker = "Schedule the next academic term before publishing results.";
      }
    }
    const correctionView = resultCorrectionView(correction, officialPublication ? term.resultCorrectionsCloseAt : null, now);
    const expired = officialPublication ? !term.resultCorrectionsCloseAt || now >= term.resultCorrectionsCloseAt :
      term.status !== "ACTIVE" || Boolean(enrollment.endedAt);
    return {
      offering, student, enrollmentId, enrollmentEnded: Boolean(enrollment.endedAt), creditCovered, officialPublication,
      result: current && canRead ? academicResultView(current) : null,
      correction: correctionView ? { ...correctionView, expired } : null,
      actions: {
        canEdit: offering.assignments.subjectTeacher && creditCovered && entryBlocker === null,
        canSubmit: offering.assignments.subjectTeacher && current?.status === "DRAFT",
        canRequestCorrection: admin && correctionBlocker === null,
        canPublish, entryBlocker, correctionBlocker, publicationBlocker, needsNextTerm,
        correctionRevision: admin && correctionBlocker === null ? current?.revision ?? 0 : null,
      },
    };
  }, "RepeatableRead");
}
