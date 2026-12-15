export interface Page<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number };
}

export type Identity = { userId: string; schoolId: string; role: "SCHOOL_ADMIN" | "TEACHER" | "STUDENT" | "GUARDIAN" | "PLATFORM_ADMIN" };
export type School = { id: string; slug: string; name: string; timezone: string };
export type AcademicSession = { id: string; name: string; startsOn: string; endsOn: string };
export type Term = AcademicSession & {
  academicSessionId: string;
  status: "DRAFT" | "ACTIVE" | "CLOSED";
  teacherEntryClosesAt: string | null;
  resultCorrectionsCloseAt: string | null;
};
export type ResultWindows = { teacherEntryClosesAt: string | null; resultCorrectionsCloseAt: string | null };
export type Offering = {
  id: string; classId: string; subjectId: string; classroom: { name: string }; subject: { name: string }; optional: boolean;
  assignments: { subjectTeacher: boolean; classTeacher: boolean };
};
export type Student = { id: string; admissionNumber: string; firstName: string; middleName: string | null; lastName: string };
export type StudentProfile = Student & { parentEmail: string | null; archivedAt: string | null; user: { username: string | null; status: string; role: Identity["role"] } | null; guardianLink: { guardian: { status: string } } | null };
export type Classroom = { id: string; name: string; parallelGroup: string | null };
export type StaffProfile = { id: string; displayName: string };
export type ClassSubject = { id: string; classId: string; subjectId: string; optional: boolean };
export type Subject = { id: string; name: string };
export type TeachingAssignment = { id: string; classId: string; staffId: string; subjectOfferingId: string | null; endedAt: string | null };
export type Enrollment = { id: string; studentId: string; classId: string; endedAt: string | null };
export type GradingConfiguration = {
  id: string;
  classId: string | null;
  subjectId: string | null;
  assessmentSchemeId: string | null;
  gradingSchemeId: string | null;
};
export type CreditActivation = { studentId: string; createdAt: string; usedAt: string | null };
export type CreditBalance = { purchased: number; activated: number; used: number; available: number };
export type Score = { componentKey: string; score: number };
export type Publication = { version: number; publishedAt: string; scores: Score[]; total: number; grade: string };
export type Result = {
  id: string; revision: number; scores: Score[]; total: number | null; grade: string | null;
  status: "DRAFT" | "SUBMITTED" | "APPROVED" | "PUBLISHED";
  classReviewRequired: boolean | null; classSignedOffAt: string | null;
  calculationStatus: "COMPLETE" | "INCOMPLETE";
  officialPublication: Pick<Publication, "version" | "publishedAt"> | null;
};
export type RosterRow = {
  enrollmentId: string; student: Student; creditCovered: boolean; result: Result | null;
  correction?: { reason: string; expiresAt: string | null; expired: boolean } | null;
};
export type ResultWorkspace = RosterRow & {
  offering: Offering; enrollmentEnded: boolean; officialPublication: Result["officialPublication"];
  actions: {
    canEdit: boolean; canSubmit: boolean; canRequestCorrection: boolean; canPublish: boolean;
    entryBlocker: string | null; correctionBlocker: string | null; publicationBlocker: string | null;
    correctionRevision: number | null; needsNextTerm: boolean;
  };
};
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
