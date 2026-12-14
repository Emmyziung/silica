import { createHash } from "node:crypto";
import type { Prisma } from "../../../generated/prisma/client.js";
import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { academicResultFields } from "./academic-result.repository.js";

const enrollmentFields = {
  id: true, classId: true, studentId: true, endedAt: true,
  student: { select: { firstName: true, lastName: true, middleName: true, admissionNumber: true } },
  offeringExclusions: { select: { offeringId: true } },
  results: { select: academicResultFields },
  resultCorrections: { where: { closedAt: null }, select: { offeringId: true, reason: true } },
  reportReview: true,
} as const;

type Enrollment = Prisma.AcademicEnrollmentGetPayload<{ select: typeof enrollmentFields }>;
type ReportOffering = { id: string; classId: string; optional: boolean; subject: { name: string } };
export type ReportResult = Enrollment["results"][number];

export function reviewVersion(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function matchesSnapshot(stored: Prisma.JsonValue, results: ReportResult[], allowPublication: boolean) {
  return Array.isArray(stored) && stored.length === results.length && results.every((result, index) => {
    const entry = stored[index];
    if (!Array.isArray(entry) || entry[0] !== result.offeringId) return false;
    if (entry[1] === result.revision) return true;
    return allowPublication && typeof entry[1] === "number" && entry[1] + 1 === result.revision &&
      result.status === "PUBLISHED" && result.publications[0]?.resultRevision === result.revision;
  });
}

export function academicReport(enrollment: Enrollment, offerings: ReportOffering[]) {
  const excluded = new Set(enrollment.offeringExclusions.map(({ offeringId }) => offeringId));
  const byOffering = new Map(enrollment.results.map((result) => [result.offeringId, result]));
  const subjects = offerings.filter(({ optional, id }) => !optional || !excluded.has(id)).map((offering) => ({
    ...offering, result: byOffering.get(offering.id) ?? null,
  }));
  const submitted = subjects.flatMap(({ result }) =>
    result && result.status !== "DRAFT" && result.totalHundredths !== null ? [result] : []);
  const complete = subjects.length > 0 && submitted.length === subjects.length;
  const pending = submitted.filter(({ status }) => status === "SUBMITTED");
  const requiresClassTeacher = pending.some(({ classReviewRequired }) => classReviewRequired !== false);
  const review = enrollment.reportReview;
  const approved = complete && pending.length === 0 &&
    (!review || (review.status === "APPROVED" && matchesSnapshot(review.snapshot, submitted, true)));
  const sent = complete && review?.status === "SENT" && matchesSnapshot(review.snapshot, submitted, false);
  const awaitingAdmin = complete && (sent || !requiresClassTeacher);
  const status = approved ? "APPROVED" :
    review?.status === "REJECTED" && !awaitingAdmin ? "REJECTED" :
    awaitingAdmin ? "AWAITING_ADMIN" :
    complete ? "READY_TO_SEND" : "COLLECTING";
  const snapshot = submitted.map(({ offeringId, revision }) => [offeringId, revision] as [string, number]);
  const percentHundredths = complete ? Math.round(submitted.reduce((sum, result) => sum + (result.totalHundredths ?? 0), 0) / submitted.length) : null;
  const version = reviewVersion([enrollment.id, enrollment.endedAt, review?.revision ?? 0, status, subjects.map(({ id, result }) => [id, result?.revision ?? 0])]);
  return { enrollment, subjects, submitted, pending, status, snapshot, percentHundredths, version };
}

export type AcademicReport = ReturnType<typeof academicReport>;

export async function loadAcademicReports(
  db: TenantTransaction, schoolId: string, termId: string, scope: {
    classId?: string; classIds?: string[]; enrollmentId?: string; enrollmentIds?: string[];
  } = {},
) {
  const classId = scope.classId ?? (scope.classIds ? { in: scope.classIds } : undefined);
  const enrollmentId = scope.enrollmentId ?? (scope.enrollmentIds ? { in: scope.enrollmentIds } : undefined);
  const where = { schoolId, termId, ...(classId === undefined ? {} : { classId }) };
  const enrollments = await db.academicEnrollment.findMany({
      where: { ...where, ...(enrollmentId ? { id: enrollmentId } : {}) },
      select: enrollmentFields,
      orderBy: [{ student: { lastName: "asc" } }, { student: { firstName: "asc" } }, { id: "asc" }],
  });
  const offerings = await db.academicSubjectOffering.findMany({
      where, orderBy: { id: "asc" }, select: {
        id: true, classId: true, optional: true, subject: { select: { name: true } },
      },
  });
  const byClass = new Map<string, ReportOffering[]>();
  for (const offering of offerings) {
    const group = byClass.get(offering.classId) ?? [];
    group.push(offering);
    byClass.set(offering.classId, group);
  }
  return enrollments.map((enrollment) => academicReport(enrollment, byClass.get(enrollment.classId) ?? []));
}

export function adminCanSeeReport({ status }: AcademicReport) {
  return status === "AWAITING_ADMIN" || status === "APPROVED" || status === "REJECTED";
}

export async function adminReportEnrollmentIds(db: TenantTransaction, schoolId: string, termId: string, classId?: string) {
  const reports = await loadAcademicReports(db, schoolId, termId, classId ? { classId } : {});
  return reports.filter((report) => adminCanSeeReport(report) && report.status !== "REJECTED")
    .map(({ enrollment }) => enrollment.id);
}

export async function adminCanReadCurrentMarks(db: TenantTransaction, schoolId: string, termId: string, scope: { classId: string; enrollmentId: string }) {
  const [report] = await loadAcademicReports(db, schoolId, termId, scope);
  return Boolean(report && adminCanSeeReport(report) && report.status !== "REJECTED");
}
