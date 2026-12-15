import { entryPath } from "../staff-api";
import type { Student } from "../staff-api";

export type ReportStatus = "COLLECTING" | "READY_TO_SEND" | "AWAITING_ADMIN" | "APPROVED" | "REJECTED";
export type ReportClass = { id: string; name: string };
export type ReportSummary = {
  enrollmentId: string;
  endedAt: string | null;
  student: Pick<Student, "firstName" | "middleName" | "lastName" | "admissionNumber">;
  status: ReportStatus;
  version: string;
  percent: number | null;
  position: number | null;
  subjectCount: number;
  submittedCount: number | null;
  canApprove: boolean;
  canSend: boolean;
  rejection: { reason: string; offeringIds: string[] } | null;
};
export type ClassReports = {
  classroom: ReportClass;
  page: number;
  pageSize: number;
  total: number;
  approvableCount: number;
  approvalVersion: string | null;
  reports: ReportSummary[];
};
export type ReportSubject = {
  offeringId: string; name: string; optional: boolean; submitted: boolean; mark: number | null; grade: string | null;
  published: boolean; canPublish: boolean;
};
export type StudentReport = ReportSummary & { classroom: ReportClass; subjects: ReportSubject[]; hasIssuedCard: boolean };

export const reportClassPath = (termId: string, classId: string) => `${entryPath(termId)}/classes/${encodeURIComponent(classId)}/reports`;

export const reportStatusLabel: Record<ReportStatus, string> = {
  COLLECTING: "Collecting marks",
  READY_TO_SEND: "Ready to send",
  AWAITING_ADMIN: "Sent for approval",
  APPROVED: "Approved",
  REJECTED: "Returned for correction",
};
