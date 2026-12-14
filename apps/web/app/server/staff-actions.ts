"use server";

import { revalidatePath } from "next/cache";
import { authorized, field, invalid, uuid } from "./action-support";
import { entryPath, termPath } from "../staff/staff-api";
import type { AcademicSession, Classroom, Result, Score, StudentProfile, Subject, TeachingAssignment, Term } from "../staff/staff-api";

type SubjectSelection = { subjectId: string; optional: boolean };
type ClassSelection = { classId: string; subjectIds: string[] };
type StudentInput = { firstName: string; lastName: string; middleName: string | null; parentEmail: string | null; admissionNumber: string };
export type ImportInput = { rows: { key: string; number: number; classId: string; student: { firstName: string; lastName: string; middleName?: string; parentEmail?: string; admissionNumber?: string } }[]; expectedActiveTermId: string };
export type ImportResponse = { accepted: { row: number }[]; errors: { row: number; message: string }[] };

const classesPage = "/staff/classes";
const studentsPage = "/staff/students";
const teachersPage = "/staff/teachers";
const setupPage = "/staff/setup";
const refreshClass = (id: string) => revalidatePath(classesPage + "/" + id);
const classPath = (classId: string) => "academic/classes/" + uuid(classId);
const studentPath = (id: string) => "academic/students/" + uuid(id);
const resultPath = (term: string, offering: string, enrollment: string) =>
  entryPath(uuid(term)) + "/offerings/" + uuid(offering) + "/results/" + uuid(enrollment);

function calendarDate(value: string, label: string) {
  const candidate = field(value, 10, label);
  const milliseconds = Date.parse(candidate + "T00:00:00.000Z");
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(candidate) || !Number.isFinite(milliseconds) ||
      new Date(milliseconds).toISOString().slice(0, 10) !== candidate) invalid(label + " is invalid.");
  return candidate;
}

function refreshAcademicSetup() {
  revalidatePath("/staff", "layout");
}

export async function createAcademicSession(name: string, startsOn: string, endsOn: string) {
  return authorized("staff", "admin", async (api) => {
    const session = await api.write<AcademicSession>("academic/sessions", "POST", {
      name: field(name, 100, "Session name").trim(),
      startsOn: calendarDate(startsOn, "Session start date"),
      endsOn: calendarDate(endsOn, "Session end date"),
    });
    refreshAcademicSetup();
    return session;
  });
}

export async function editAcademicSession(id: string, name: string, startsOn: string, endsOn: string) {
  return authorized("staff", "admin", async (api) => {
    const session = await api.write<AcademicSession>("academic/sessions/" + uuid(id), "PATCH", {
      name: field(name, 100, "Session name").trim(),
      startsOn: calendarDate(startsOn, "Session start date"),
      endsOn: calendarDate(endsOn, "Session end date"),
    });
    refreshAcademicSetup();
    return session;
  });
}

export async function createAcademicTerm(academicSessionId: string, name: string, startsOn: string, endsOn: string) {
  return authorized("staff", "admin", async (api) => {
    const term = await api.write<Term>("academic/terms", "POST", {
      academicSessionId: uuid(academicSessionId),
      name: field(name, 100, "Term name").trim(),
      startsOn: calendarDate(startsOn, "Term start date"),
      endsOn: calendarDate(endsOn, "Term end date"),
    });
    refreshAcademicSetup();
    return term;
  });
}

export async function editAcademicTerm(id: string, name: string, startsOn: string, endsOn: string) {
  return authorized("staff", "admin", async (api) => {
    const term = await api.write<Term>("academic/terms/" + uuid(id), "PATCH", {
      name: field(name, 100, "Term name").trim(),
      startsOn: calendarDate(startsOn, "Term start date"),
      endsOn: calendarDate(endsOn, "Term end date"),
    });
    refreshAcademicSetup();
    return term;
  });
}

export async function transitionAcademicTerm(id: string, action: "activate" | "close") {
  return authorized("staff", "admin", async (api) => {
    if (action !== "activate" && action !== "close") invalid("The term action is invalid.");
    const term = await api.write<Term>(`academic/terms/${uuid(id)}/${action}`, "POST", {});
    refreshAcademicSetup();
    return term;
  });
}

export async function createClass(name: string, parallelGroup: string | null) {
  return authorized("staff", "admin", async (api) => {
    const result = await api.write<Classroom>("academic/classes", "POST", {
      name: field(name, 100, "Class name").trim(),
      parallelGroup: parallelGroup === null ? null : field(parallelGroup, 100, "Year group").trim(),
    });
    revalidatePath("/staff");
    revalidatePath(classesPage);
    revalidatePath(setupPage);
    return result;
  });
}

export async function editClass(id: string, name: string, parallelGroup: string | null) {
  return authorized("staff", "admin", async (api) => {
    await api.write(classPath(id), "PATCH", { name: field(name, 100, "Class name").trim(),
      parallelGroup: parallelGroup === null ? null : field(parallelGroup, 100, "Year group").trim() });
    revalidatePath("/staff");
    revalidatePath(classesPage);
    refreshClass(id);
  });
}

export async function deleteClass(id: string) {
  return authorized("staff", "admin", async (api) => {
    await api.write(classPath(id), "DELETE", {});
    revalidatePath("/staff");
    revalidatePath(classesPage);
    revalidatePath(setupPage);
    refreshClass(id);
  });
}

export async function createSubject(name: string) {
  return authorized("staff", "admin", async (api) => {
    const subject = await api.write<Subject>("academic/subjects", "POST", { name: field(name, 100, "Subject name").trim() });
    revalidatePath("/staff");
    revalidatePath(classesPage);
    revalidatePath(teachersPage);
    revalidatePath(setupPage);
    return subject;
  });
}

export async function setClassSubjects(termId: string, classId: string, subjects: SubjectSelection[]) {
  return authorized("staff", "admin", async (api) => {
    if (!Array.isArray(subjects) || subjects.length > 100) invalid("Choose up to 100 subjects.");
    const rows = subjects.map(({ subjectId, optional }) => {
      if (typeof optional !== "boolean") invalid("A subject selection is invalid.");
      return { subjectId: uuid(subjectId), optional };
    });
    await api.write(termPath(uuid(termId)) + "/classes/" + uuid(classId) + "/subjects", "PUT", { subjects: rows });
    refreshClass(classId);
    revalidatePath(classesPage);
    revalidatePath(teachersPage);
    revalidatePath(setupPage);
  });
}

export async function setClassTeacher(termId: string, classId: string, staffId: string) {
  return authorized("staff", "admin", async (api) => {
    const path = termPath(uuid(termId));
    const id = uuid(classId);
    const teacher = uuid(staffId);
    let assignment: TeachingAssignment | undefined;
    for (let page = 1; !assignment; page++) {
      const entries = await api.get<TeachingAssignment[]>(path + "/assignments?classId=" + id + "&pageSize=100&page=" + page);
      assignment = entries.find(({ endedAt, subjectOfferingId }) => !endedAt && !subjectOfferingId);
      if (entries.length < 100) break;
    }
    if (assignment?.staffId !== teacher) {
      await api.write(assignment ? path + "/assignments/" + assignment.id + "/replace" : path + "/class-teachers",
        "POST", assignment ? { staffId: teacher } : { staffId: teacher, classId: id });
    }
    refreshClass(id);
    revalidatePath("/staff");
    revalidatePath(classesPage);
  });
}

export async function assignTeacherSubjects(termId: string, staffId: string, classes: ClassSelection[]) {
  return authorized("staff", "admin", async (api) => {
    if (!Array.isArray(classes) || classes.length < 1 || classes.length > 50) invalid("Choose between 1 and 50 classes.");
    const rows = classes.map(({ classId, subjectIds }) => {
      if (!Array.isArray(subjectIds) || subjectIds.length < 1 || subjectIds.length > 100) invalid("Choose between 1 and 100 subjects.");
      return { classId: uuid(classId), subjectIds: subjectIds.map(uuid) };
    });
    await api.write(termPath(uuid(termId)) + "/teacher-subjects", "PUT", { staffId: uuid(staffId), classes: rows });
    revalidatePath(teachersPage);
    revalidatePath("/staff/results");
    revalidatePath(setupPage);
  });
}

export async function addStudent(input: StudentInput) {
  return authorized("staff", "admin", async (api) => {
    const student = await api.write<StudentProfile>("academic/students", "POST", {
      firstName: field(input.firstName, 100, "First name"), lastName: field(input.lastName, 100, "Last name"),
      middleName: input.middleName === null ? null : field(input.middleName, 100, "Middle name"),
      parentEmail: input.parentEmail === null ? null : field(input.parentEmail, 320, "Parent email"),
      admissionNumber: field(input.admissionNumber, 64, "ID number"),
    });
    revalidatePath(studentsPage);
    revalidatePath(setupPage);
    return student;
  });
}

export async function nextStudentId() {
  return authorized("staff", "admin", (api) => api.get<{ admissionNumber: string }>("academic/students/generated-id"));
}

export async function enrollStudent(termId: string, studentId: string, classId: string) {
  return authorized("staff", "admin", async (api) => {
    const id = uuid(classId);
    await api.write(termPath(uuid(termId)) + "/enrollments", "POST", { studentId: uuid(studentId), classId: id });
    revalidatePath(studentsPage);
    revalidatePath(classesPage);
    revalidatePath("/staff");
    revalidatePath(setupPage);
    refreshClass(id);
  });
}

export async function importStudentBatch(input: ImportInput) {
  return authorized("staff", "admin", async (api) => {
    if (!input || !Array.isArray(input.rows) || input.rows.length < 1 || input.rows.length > 15) invalid("Send between 1 and 15 students at a time.");
    for (const row of input.rows) {
      uuid(row.key);
      uuid(row.classId);
      if (!Number.isSafeInteger(row.number) || row.number < 2) invalid("A spreadsheet row number is invalid.");
    }
    const result = await api.write<ImportResponse>("academic/students/import", "POST", {
      expectedActiveTermId: uuid(input.expectedActiveTermId), rows: input.rows,
    });
    if (result.accepted.length) revalidatePath(setupPage);
    return result;
  });
}

export async function updateParentEmail(studentId: string, parentEmail: string | null) {
  return authorized("staff", "admin", async (api) => {
    await api.write(studentPath(studentId), "PATCH", {
      parentEmail: parentEmail === null ? null : field(parentEmail, 320, "Parent email"),
    });
    revalidatePath(studentsPage);
  });
}

export async function setParentAccess(studentId: string, approved: boolean) {
  return authorized("staff", "admin", async (api) => {
    if (typeof approved !== "boolean") invalid("The parent access change is invalid.");
    await api.write(studentPath(studentId) + "/guardian", approved ? "POST" : "DELETE", {});
    revalidatePath(studentsPage);
  });
}

export async function updateClassContact(termId: string, classId: string, enrollmentId: string, parentEmail: string | null) {
  return authorized("staff", "portal", async (api) => {
    await api.write(entryPath(uuid(termId)) + "/classes/" + uuid(classId) + "/contacts/" + uuid(enrollmentId), "PUT", {
      parentEmail: parentEmail === null ? null : field(parentEmail, 320, "Parent email"),
    });
    refreshClass(classId);
    revalidatePath("/staff");
    revalidatePath("/staff/results");
  });
}

export async function allocateCredit(termId: string, studentId: string) {
  return authorized("staff", "admin", async (api) => {
    await api.write(termPath(uuid(termId)) + "/credits/students/" + uuid(studentId), "PUT", {});
    revalidatePath("/staff/credits");
    revalidatePath(setupPage);
  });
}

export async function setTeacherCutoff(termId: string, teacherEntryClosesAt: string) {
  return authorized("staff", "admin", async (api) => {
    if (!Number.isFinite(Date.parse(field(teacherEntryClosesAt, 40, "Entry cutoff")))) invalid("The entry cutoff is invalid.");
    await api.write(entryPath(uuid(termId)) + "/lifecycle", "PUT", { teacherEntryClosesAt });
    revalidatePath("/staff/results", "layout");
    revalidatePath("/staff");
  });
}

export async function setParticipation(termId: string, offeringId: string, enrollmentId: string, included: boolean) {
  return authorized("staff", "portal", async (api) => {
    if (typeof included !== "boolean") invalid("The participation setting is invalid.");
    await api.write(entryPath(uuid(termId)) + "/offerings/" + uuid(offeringId) + "/roster/" + uuid(enrollmentId) + "/participation", "PUT", { included });
    revalidatePath("/staff/results/" + offeringId);
  });
}

export async function saveResult(termId: string, offeringId: string, enrollmentId: string, revision: number, scores: Score[]) {
  return authorized("staff", "portal", async (api) => {
    if (!Number.isSafeInteger(revision) || revision < 0 || !Array.isArray(scores) || scores.length > 100) invalid("The marks are invalid.");
    const result = await api.write<Result>(resultPath(termId, offeringId, enrollmentId), "PUT", { revision, scores });
    revalidatePath("/staff/results");
    revalidatePath("/staff/results/close-blockers");
    revalidatePath("/staff/results/audit");
    revalidatePath("/staff");
    revalidatePath("/staff/results/" + offeringId + "/" + enrollmentId);
    revalidatePath("/staff/classes/[classId]", "page");
    revalidatePath("/staff/classes/[classId]/students/[enrollmentId]", "page");
    return result;
  });
}

export async function transitionResult(termId: string, offeringId: string, enrollmentId: string, action: "submit" | "publish", revision: number) {
  return authorized("staff", action === "publish" ? "admin" : "portal", async (api) => {
    if ((action !== "submit" && action !== "publish") || !Number.isSafeInteger(revision) || revision < 0) invalid("The result action is invalid.");
    const result = await api.write<Result>(resultPath(termId, offeringId, enrollmentId) + "/" + action, "POST", { revision });
    revalidatePath("/staff/results");
    revalidatePath("/staff/results/close-blockers");
    revalidatePath("/staff/results/audit");
    revalidatePath("/staff");
    revalidatePath("/staff/results/" + offeringId + "/" + enrollmentId);
    if (action === "publish") revalidatePath("/staff/results/" + offeringId + "/" + enrollmentId + "/history");
    revalidatePath("/staff/results/" + offeringId);
    revalidatePath("/staff/classes/[classId]", "page");
    revalidatePath("/staff/classes/[classId]/students/[enrollmentId]", "page");
    return result;
  });
}

export async function requestResultCorrection(termId: string, offeringId: string, enrollmentId: string, revision: number, reason: string) {
  return authorized("staff", "admin", async (api) => {
    if (!Number.isSafeInteger(revision) || revision < 0) invalid("Reload the result before opening a correction.");
    await api.write(resultPath(termId, offeringId, enrollmentId) + "/request-correction", "POST", {
      revision, reason: field(reason, 500, "Reason").trim(),
    });
    revalidatePath("/staff/results", "layout");
    revalidatePath("/staff");
    revalidatePath("/staff/classes/[classId]", "page");
    revalidatePath("/staff/classes/[classId]/students/[enrollmentId]", "page");
  });
}
