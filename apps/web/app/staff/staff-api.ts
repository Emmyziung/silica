export class StaffApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly requestId?: string) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit, authenticated = true): Promise<T> {
  const response = await fetch(`/api/v1/${path}`, { ...init, cache: "no-store" });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || typeof body !== "object" || !("data" in body)) {
    if (response.status === 401 && authenticated) window.dispatchEvent(new Event("staff-session-expired"));
    throw new StaffApiError(response.status, body?.error?.code ?? "STAFF_REQUEST_FAILED",
      body?.error?.message ?? "The school service returned an unexpected response.", body?.error?.requestId);
  }
  return body as T;
}

export async function read<T>(path: string, authenticated = true) {
  return (await request<{ data: T }>(path, undefined, authenticated)).data;
}

export interface Page<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number };
}

export function list<T>(path: string, page = 1, pageSize = 25) {
  const separator = path.includes("?") ? "&" : "?";
  return request<Page<T>>(`${path}${separator}page=${page}&pageSize=${pageSize}`);
}

export async function all<T>(path: string) {
  const first = await list<T>(path, 1, 100);
  const data = [...first.data];
  for (let page = 2; (page - 1) * first.meta.pageSize < first.meta.total; page++) {
    data.push(...(await list<T>(path, page, 100)).data);
  }
  return data;
}

export async function write<T>(path: string, method: "POST" | "PUT" | "PATCH" | "DELETE", value: object, csrfToken?: string) {
  const token = csrfToken ?? (await read<{ csrfToken: string }>("auth/session/csrf-token")).csrfToken;
  const init = { method, headers: { "content-type": "application/json", "x-csrf-token": token }, body: JSON.stringify(value) };
  return (await request<{ data: T }>(path, init, csrfToken === undefined)).data;
}

export type Identity = { userId: string; schoolId: string; role: "SCHOOL_ADMIN" | "TEACHER" | "STUDENT" | "GUARDIAN" | "PLATFORM_ADMIN" };
export type School = { id: string; slug: string; name: string; timezone: string };
export type Term = { id: string; name: string; startsOn: string; endsOn: string };
export type ResultWindows = { teacherEntryClosesAt: string | null; resultCorrectionsCloseAt: string | null };
export type Offering = {
  id: string; classId: string; classroom: { name: string }; subject: { name: string }; optional: boolean;
  assignments: { subjectTeacher: boolean; classTeacher: boolean };
};
export type Student = { id: string; admissionNumber: string; firstName: string; middleName: string | null; lastName: string };
export type StudentProfile = Student & { parentEmail: string | null; guardianLink: { guardian: { status: string } } | null };
export type Classroom = { id: string; name: string; parallelGroup: string | null };
export type StaffProfile = { id: string; displayName: string };
export type ClassSubject = { id: string; classId: string; subjectId: string; optional: boolean };
export type Subject = { id: string; name: string };
export type TeachingAssignment = { id: string; classId: string; staffId: string; subjectOfferingId: string | null; endedAt: string | null };
export type Enrollment = { id: string; studentId: string; classId: string; endedAt: string | null };
export type Score = { componentKey: string; score: number };
export type Publication = { version: number; publishedAt: string; scores: Score[]; total: number; grade: string };
export type Result = {
  revision: number; scores: Score[]; total: number | null; grade: string | null;
  status: "DRAFT" | "SUBMITTED" | "APPROVED" | "PUBLISHED";
  classReviewRequired: boolean | null; classSignedOffAt: string | null;
  calculationStatus: "COMPLETE" | "INCOMPLETE";
  officialPublication: Pick<Publication, "version" | "publishedAt"> | null;
};
export type RosterRow = { enrollmentId: string; student: Student; creditCovered: boolean; result: Result | null };
export type AssessmentComponent = { key: string; name: string; maximum: number };
export type Rules = { assessment: { name: string; components: AssessmentComponent[] }; grading: { name: string } };

export const entryPath = (termId: string) => `academic/result-entry/terms/${termId}`;
export const termPath = (termId: string) => `academic/terms/${termId}`;

export function studentName(student: Pick<Student, "firstName" | "middleName" | "lastName">) {
  return [student.firstName, student.middleName, student.lastName].filter(Boolean).join(" ");
}

export function formatDate(value: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone, hour12: false }).format(new Date(value));
}
