"use server";

import { revalidatePath } from "next/cache";
import { termPath, type Enrollment, type StudentProfile } from "../staff/staff-api";
import { authorized, field, invalid, uuid } from "./action-support";

const placementPath = (termId: string, enrollmentId: string) => `${termPath(uuid(termId))}/enrollments/${uuid(enrollmentId)}`;

export async function transferStudent(termId: string, enrollmentId: string, classId: string) {
  return authorized("staff", "admin", async (api) => {
    const result = await api.write<Enrollment & { resultTransfer: { historyComponents: string[] }[] }>(
      placementPath(termId, enrollmentId) + "/transfer", "POST", { classId: uuid(classId) },
    );
    revalidatePath("/staff", "layout");
    return result;
  });
}

export async function withdrawStudent(termId: string, enrollmentId: string) {
  return authorized("staff", "admin", async (api) => {
    const result = await api.write<Enrollment>(placementPath(termId, enrollmentId) + "/withdraw", "POST", {});
    revalidatePath("/staff", "layout");
    return result;
  });
}

export async function archiveStudent(studentId: string) {
  return authorized("staff", "admin", async (api) => {
    const student = await api.write<StudentProfile>(`academic/students/${uuid(studentId)}/archive`, "POST", {});
    revalidatePath("/staff", "layout");
    return student;
  });
}

export async function setStudentAccount(studentId: string, fields: FormData) {
  return authorized("staff", "admin", async (api) => {
    const path = `academic/students/${uuid(studentId)}/account`;
    const operation = fields.get("operation");
    if (operation === "revoke") await api.write(path, "DELETE", {});
    else if (operation === "resend") await api.write(path + "/resend", "POST", {});
    else if (operation === "link" || operation === "invite") {
      const email = field(fields.get("email"), 320, "Email").trim();
      const body = operation === "link" ? { mode: operation, email } :
        { mode: operation, email, username: field(fields.get("username"), 64, "Username").trim() };
      await api.write(path, "POST", body);
    } else invalid("Choose a student account action.");
    revalidatePath("/staff/students");
  });
}

export async function changeReportNotice(studentId: string, enrollmentId: string, version: number, role: "STUDENT" | "GUARDIAN", action: "resend" | "cancel") {
  return authorized("staff", "admin", async (api) => {
    if (!Number.isSafeInteger(version) || version < 1 || (role !== "STUDENT" && role !== "GUARDIAN") || (action !== "resend" && action !== "cancel")) {
      invalid("Select a report card and recipient.");
    }
    const base = `academic/students/${uuid(studentId)}/report-notifications/${uuid(enrollmentId)}`;
    return api.write(base + "/" + action, "POST", { version, role });
  });
}
