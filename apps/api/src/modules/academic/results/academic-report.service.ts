import type { Prisma } from "../../../generated/prisma/client.js";
import { withTenantTransaction, type TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError, ForbiddenError, NotFoundError } from "../../../shared/errors/http-errors.js";
import { auditAcademicAction } from "../academic-audit.js";
import { pageWindow, type AcademicPage } from "../academic.schema.js";
import { lockAcademicAccount, requireAcademicRecord, writeAcademicRecord } from "../academic-transaction.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import { adminCanSeeReport, loadAcademicReports, reviewVersion, type AcademicReport } from "./academic-report-state.js";
import type { ResultActor } from "./academic-result-context.js";
import { AcademicResultLifecycleRepository } from "./academic-result-lifecycle.repository.js";
import type { ResultQueueQuery } from "./academic-result-lifecycle.schema.js";
import { requireResultWorkflowWindow, resultClock } from "./academic-result-policy.js";
import { AcademicResultRepository } from "./academic-result.repository.js";

export type ReportClass = { termId: string; classId: string };
type Term = NonNullable<Awaited<ReturnType<AcademicPeriodRepository["term"]>>>;
type ReportWindow = { term: Term; now: Date };

async function requireReportClass(db: TenantTransaction, actor: ResultActor, { termId, classId }: ReportClass) {
  const classroom = requireAcademicRecord(await db.academicClass.findFirst({
    where: { schoolId: actor.schoolId, id: classId }, select: { id: true, name: true },
  }));
  if (actor.role !== "SCHOOL_ADMIN" &&
    !await new AcademicResultRepository(db, actor.schoolId, termId).classAssignment(actor.userId, classId)) {
    throw new ForbiddenError();
  }
  return classroom;
}

export function listAssignedReportClasses(actor: ResultActor, termId: string) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    requireAcademicRecord(await new AcademicPeriodRepository(db, actor.schoolId).term(termId));
    return db.academicClass.findMany({
      where: { schoolId: actor.schoolId, teachingAssignments: { some: {
        schoolId: actor.schoolId, termId, endedAt: null, subjectOfferingId: null, staff: { userId: actor.userId },
      } } }, select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }],
    });
  });
}

function reportSubjectWindow(report: AcademicReport, result: AcademicReport["pending"][number], { term, now }: ReportWindow) {
  requireResultWorkflowWindow(term, {
    enrollmentEnded: report.enrollment.endedAt !== null,
    published: result.publications.length > 0,
    correctionOpen: report.enrollment.resultCorrections.some(({ offeringId }) => offeringId === result.offeringId),
  }, now);
}

function inReviewWindow(report: AcademicReport, window: ReportWindow) {
  try {
    if (report.pending.length === 0) return false;
    for (const result of report.pending) reportSubjectWindow(report, result, window);
    return true;
  } catch (error) {
    if (error instanceof ConflictError) return false;
    throw error;
  }
}

function rankByEnrollment(reports: AcademicReport[]) {
  const ranked = reports.flatMap(({ enrollment, status, percentHundredths }) =>
    !enrollment.endedAt && status !== "REJECTED" && percentHundredths !== null ? [{ id: enrollment.id, percentHundredths }] : []);
  ranked.sort((a, b) => b.percentHundredths - a.percentHundredths);
  const positions = new Map<string, number>();
  let position = 0;
  for (const [index, entry] of ranked.entries()) {
    if (ranked[index - 1]?.percentHundredths !== entry.percentHundredths) position = index + 1;
    positions.set(entry.id, position);
  }
  return positions;
}

function reportSummary(report: AcademicReport, position: number | null, schoolAdmin: boolean, window: ReportWindow) {
  const { enrollment, status, version, percentHundredths } = report;
  const rejected = status === "REJECTED";
  const canSend = !schoolAdmin && (status === "READY_TO_SEND" || (rejected && percentHundredths !== null)) && inReviewWindow(report, window);
  return {
    enrollmentId: enrollment.id, endedAt: enrollment.endedAt, student: enrollment.student, status, version,
    percent: percentHundredths !== null && !(schoolAdmin && rejected) ? percentHundredths / 100 : null,
    position,
    subjectCount: report.subjects.length,
    submittedCount: schoolAdmin && rejected ? null : report.submitted.length,
    canApprove: schoolAdmin && status === "AWAITING_ADMIN" && inReviewWindow(report, window),
    canSend,
    rejection: rejected ? {
      reason: enrollment.reportReview?.rejectionReason,
      offeringIds: enrollment.reportReview?.returnedOfferingIds ?? [],
    } : null,
  };
}

function bulkSelection(reports: AcademicReport[], window: ReportWindow) {
  const ready = reports.filter((report) => report.status === "AWAITING_ADMIN" && inReviewWindow(report, window));
  return { ready, version: reviewVersion(ready.map(({ version }) => version).sort()) };
}

function readReviewClass<T>(actor: ResultActor, scope: ReportClass, view: (
  reports: AcademicReport[], window: ReportWindow, classroom: { id: string; name: string }, db: TenantTransaction,
) => T) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const term = requireAcademicRecord(await new AcademicPeriodRepository(db, actor.schoolId).term(scope.termId));
    const classroom = await requireReportClass(db, actor, scope);
    const reports = await loadAcademicReports(db, actor.schoolId, scope.termId, { classId: scope.classId });
    return view(reports, { term, now: await resultClock(db) }, classroom, db);
  }, "RepeatableRead");
}

export function listClassReports(actor: ResultActor, scope: ReportClass, { page, pageSize }: AcademicPage) {
  return readReviewClass(actor, scope, (reports, window, classroom) => {
    const admin = actor.role === "SCHOOL_ADMIN";
    const visible = admin ? reports.filter(adminCanSeeReport) :
      reports.filter(({ enrollment }) => !enrollment.endedAt || enrollment.results.length);
    const positions = rankByEnrollment(reports);
    const bulk = admin ? bulkSelection(visible, window) : null;
    return {
      classroom, page, pageSize, total: visible.length, approvableCount: bulk?.ready.length ?? 0,
      approvalVersion: bulk?.ready.length ? bulk.version : null,
      reports: visible.slice((page - 1) * pageSize, page * pageSize)
        .map((report) => reportSummary(report, positions.get(report.enrollment.id) ?? null, admin, window)),
    };
  });
}

export function listAcademicReportQueue(actor: ResultActor, termId: string, page: AcademicPage, scope: Pick<ResultQueueQuery, "classId" | "reportStatus">) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const term = requireAcademicRecord(await new AcademicPeriodRepository(db, actor.schoolId).term(termId));
    const admin = actor.role === "SCHOOL_ADMIN";
    const classrooms = await db.academicClass.findMany({
      where: { schoolId: actor.schoolId, ...(scope.classId ? { id: scope.classId } : {}),
        ...(!admin ? { teachingAssignments: { some: {
          schoolId: actor.schoolId, termId, subjectOfferingId: null, endedAt: null, staff: { userId: actor.userId },
        } } } : {}),
      }, select: { id: true, name: true },
    });
    const reports = await loadAcademicReports(db, actor.schoolId, termId, { classIds: classrooms.map(({ id }) => id) });
    const visible = reports.filter((report) => (!scope.reportStatus || report.status === scope.reportStatus) &&
      (admin ? adminCanSeeReport(report) : !report.enrollment.endedAt || report.enrollment.results.length > 0));
    const { skip, take } = pageWindow(page);
    const now = await resultClock(db);
    const byId = new Map(classrooms.map((classroom) => [classroom.id, classroom]));
    return { total: visible.length, records: visible.slice(skip, skip + take).map((report) => ({
      ...reportSummary(report, null, admin, { term, now }), classroom: byId.get(report.enrollment.classId)!,
    })) };
  }, "RepeatableRead");
}

export function readStudentReport(actor: ResultActor, scope: ReportClass, enrollmentId: string) {
  return readReviewClass(actor, scope, async (reports, window, classroom, db) => {
    const report = reports.find(({ enrollment }) => enrollment.id === enrollmentId);
    const admin = actor.role === "SCHOOL_ADMIN";
    if (!report || (admin && !adminCanSeeReport(report))) throw new NotFoundError();
    const summary = reportSummary(report, rankByEnrollment(reports).get(enrollmentId) ?? null, admin, window);
    const subjects = report.subjects.map(({ id, optional, subject, result }) => {
      const visible = result && (!admin || report.status !== "REJECTED") && result.status !== "DRAFT";
      return {
        offeringId: id, name: subject.name, optional, submitted: Boolean(visible),
        mark: visible && result.totalHundredths !== null ? result.totalHundredths / 100 : null,
        grade: visible ? result.grade : null,
        published: Boolean(result?.publications.length),
        canPublish: admin && summary.status === "APPROVED" && result?.status === "APPROVED" &&
          (result.publications.length > 0 ? Boolean(window.term.resultCorrectionsCloseAt && window.now < window.term.resultCorrectionsCloseAt) :
            Boolean(!report.enrollment.endedAt && window.term.status === "ACTIVE" &&
              window.term.teacherEntryClosesAt && window.now >= window.term.teacherEntryClosesAt)),
        revision: visible ? result.revision : null,
      };
    }).sort((a, b) => a.name.localeCompare(b.name));
    const issued = await db.academicReportCard.findFirst({ where: { schoolId: actor.schoolId, enrollmentId }, select: { version: true } });
    return { ...summary, classroom, subjects, hasIssuedCard: issued !== null };
  });
}

type ReportAction = { kind: "send" | "approve"; version: string } |
  { kind: "reject"; version: string; reason: string; offeringIds: string[] };

async function recordReview(
  db: TenantTransaction, actor: ResultActor, report: AcademicReport,
  fields: Pick<Prisma.AcademicReportReviewUncheckedCreateInput, "status" | "snapshot" | "sentAt" | "sentById" |
    "decidedAt" | "decidedById" | "rejectionReason" | "returnedOfferingIds">,
) {
  const key = { schoolId: actor.schoolId, enrollmentId: report.enrollment.id };
  await db.academicReportReview.upsert({
    where: { schoolId_enrollmentId: key }, create: { ...key, ...fields },
    update: { ...fields, revision: { increment: 1 } }, select: { enrollmentId: true },
  });
}

function staleReport(): never {
  throw new ConflictError({ code: "RESULT_REVISION_CONFLICT", message: "Results have changed. Reload the report before continuing." });
}

function writeReportClass<T>(actor: ResultActor, scope: ReportClass, write: (
  db: TenantTransaction, reports: AcademicReport[], window: ReportWindow,
) => Promise<T>) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    const term = requireAcademicRecord(await new AcademicPeriodRepository(db, actor.schoolId).lockTerm(scope.termId));
    const account = await lockAcademicAccount(db, actor.schoolId, actor.userId);
    if (account?.status !== "ACTIVE" || account.role !== actor.role) throw new ForbiddenError();
    await requireReportClass(db, actor, scope);
    return write(db, await loadAcademicReports(db, actor.schoolId, scope.termId, { classId: scope.classId }), { term, now: await resultClock(db) });
  });
}

async function approveReport(db: TenantTransaction, actor: ResultActor, report: AcademicReport, { term, now }: ReportWindow) {
  const repository = new AcademicResultRepository(db, actor.schoolId, term.id);
  const review = report.enrollment.reportReview;
  const sentAt = review?.status === "SENT" ? review.sentAt : null;
  const snapshot: [string, number][] = [];
  for (const result of report.submitted) {
    const approved = result.status === "SUBMITTED" ? await repository.transition(result.offeringId, report.enrollment.id, {
      status: "APPROVED", ...(result.classReviewRequired ? { classSignedOffAt: sentAt } : {}),
    }) : result;
    snapshot.push([approved.offeringId, approved.revision]);
  }
  await recordReview(db, actor, report, {
    status: "APPROVED", snapshot, sentAt, sentById: sentAt ? review?.sentById ?? null : null,
    decidedById: actor.userId, decidedAt: now, rejectionReason: null, returnedOfferingIds: [],
  });
  await auditAcademicAction(db, actor, "academic.report_approved", "ENROLLMENT", report.enrollment.id, {
    termId: term.id, classId: report.enrollment.classId, subjects: snapshot,
  });
}

async function rejectReport(db: TenantTransaction, actor: ResultActor, report: AcademicReport, window: ReportWindow,
  { offeringIds, reason }: Extract<ReportAction, { kind: "reject" }>,
) {
  const selected = report.submitted.filter((result) => offeringIds.includes(result.offeringId));
  if (selected.length !== offeringIds.length) throw new ConflictError({ message: "Select subjects from this report." });
  const { term, now } = window;
  const lifecycle = new AcademicResultLifecycleRepository(db, actor.schoolId, term.id);
  const repository = new AcademicResultRepository(db, actor.schoolId, term.id);
  for (const result of selected) {
    requireResultWorkflowWindow(term, {
      enrollmentEnded: report.enrollment.endedAt !== null, published: result.publications.length > 0, correctionOpen: true,
    }, now);
    await lifecycle.openCorrection(result.offeringId, report.enrollment, reason, now);
    await repository.transition(result.offeringId, report.enrollment.id, { status: "DRAFT", classReviewRequired: null, classSignedOffAt: null });
    await auditAcademicAction(db, actor, "academic.result_correction_requested", "RESULT", result.id, {
      termId: term.id, offeringId: result.offeringId, enrollmentId: report.enrollment.id, reason,
      before: { status: result.status, revision: result.revision }, after: { status: "DRAFT", revision: result.revision + 1 },
    });
  }
  const review = report.enrollment.reportReview;
  await recordReview(db, actor, report, {
    status: "REJECTED", snapshot: report.snapshot, sentAt: review?.sentAt ?? null, sentById: review?.sentById ?? null,
    decidedById: actor.userId, decidedAt: now, rejectionReason: reason, returnedOfferingIds: offeringIds,
  });
  await auditAcademicAction(db, actor, "academic.report_rejected", "ENROLLMENT", report.enrollment.id, {
    termId: term.id, classId: report.enrollment.classId, offeringIds, reason,
  });
}

export function transitionStudentReport(actor: ResultActor, scope: ReportClass, enrollmentId: string, action: ReportAction) {
  if (action.kind === "send" ? actor.role !== "TEACHER" : actor.role !== "SCHOOL_ADMIN") throw new ForbiddenError();
  return writeReportClass(actor, scope, async (db, reports, window) => {
    const report = reports.find(({ enrollment }) => enrollment.id === enrollmentId);
    const admin = actor.role === "SCHOOL_ADMIN";
    if (!report) throw new NotFoundError();
    if (report.version !== action.version) staleReport();
    if (admin && !adminCanSeeReport(report)) throw new NotFoundError();
    const summary = reportSummary(report, null, admin, window);
    if (action.kind === "send" && summary.canSend) {
      await recordReview(db, actor, report, {
        status: "SENT", snapshot: report.snapshot, sentAt: window.now, sentById: actor.userId,
        decidedAt: null, decidedById: null, rejectionReason: null, returnedOfferingIds: [],
      });
      await auditAcademicAction(db, actor, "academic.report_sent", "ENROLLMENT", enrollmentId, {
        termId: scope.termId, classId: scope.classId, subjects: report.snapshot,
      });
    } else if (action.kind === "approve" && summary.canApprove) {
      await approveReport(db, actor, report, window);
    } else if (action.kind === "reject" && summary.canApprove) {
      await rejectReport(db, actor, report, window, action);
    } else {
      throw new ConflictError({ message: "This report is not ready for that action." });
    }
    return { enrollmentId };
  });
}

export function approveClassReports(actor: ResultActor, scope: ReportClass, version: string) {
  if (actor.role !== "SCHOOL_ADMIN") throw new ForbiddenError();
  return writeReportClass(actor, scope, async (db, reports, window) => {
    const selection = bulkSelection(reports, window);
    if (selection.version !== version || !selection.ready.length) staleReport();
    for (const report of selection.ready) await approveReport(db, actor, report, window);
    return { approvedCount: selection.ready.length };
  });
}
