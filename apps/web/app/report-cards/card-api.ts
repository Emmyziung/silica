import type { Student } from "../staff/staff-api";

export const cardPage = "/staff/results/report-cards";
export const cardApi = "academic/report-cards";
export const classCardPath = (term: string, classId?: string) =>
  cardApi + "/terms/" + encodeURIComponent(term) + "/classes" + (classId ? "/" + encodeURIComponent(classId) : "");
export const cardStudentPath = (term: string, classId: string, enrollmentId: string) =>
  classCardPath(term, classId) + "/students/" + encodeURIComponent(enrollmentId);
export const studentCardPath = "student/report-cards";
export const guardianCardPath = (studentId: string) => "guardian/students/" + encodeURIComponent(studentId) + "/report-cards";

type Signatory = { name: string; title: string; signatureLine: boolean };
export type CardComments = { teacher: string; principal: string };
export type CardSettings = {
  address: string; contact: string; showTeacherComment: boolean; showPrincipalComment: boolean;
  teacherSignatory: Signatory; principalSignatory: Signatory; showPosition: boolean; logoId: string | null;
};
type CardSubject = {
  resultId: string; version: number; name: string; totalHundredths: number; grade: string;
  grading: { id: string; name: string; passMark: number; bands: { minimum: number; label: string }[] };
  components: { name: string; maximum: number; score: number | null }[];
};
export type CardStudent = Pick<Student, "firstName" | "middleName" | "lastName" | "admissionNumber">;
export type CardSnapshot = {
  templateVersion: 1;
  school: { name: string; timezone: string; address: string; contact: string; logoId: string | null };
  student: CardStudent;
  classroom: string; term: string; session: string;
  subjects: CardSubject[];
  averageHundredths: number;
  position: { rank: number; size: number } | null;
  comments: { teacher: string | null; principal: string | null };
  signatories: Signatory[];
};
type CardVersion = { version: number; issuedAt: string };
export type IssuedCard = CardVersion & { enrollmentId: string; snapshot: CardSnapshot };
export type ClassCardRow = {
  student: CardStudent; enrollmentId: string; endedAt: string | null; current: CardVersion | null;
  changed: boolean; ready: boolean; ranked: boolean; missingSubjects: string[];
};
export type CardClass = {
  className: string; term: string; rows: ClassCardRow[]; batchPreview: string | null; ranked: boolean; cohortReady: boolean;
};
export type CardWorkspace = {
  versions: CardVersion[];
  candidate: (ClassCardRow & { preview: string | null; comments: CardComments; snapshot: CardSnapshot | null }) | null;
};
export type CardBatch = { termId: string; classId: string; cards: IssuedCard[] };
export type GuardianCard = CardVersion & { enrollmentId: string; term: string; session: string; classroom: string };

export function reportCardsHref(term: string, classId: string, extra?: Record<string, string>) {
  return cardPage + "?" + new URLSearchParams({ term, classId, ...extra });
}
