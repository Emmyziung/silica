"use server";

import { revalidatePath } from "next/cache";
import { termPath, type Enrollment, type StudentProfile } from "../staff/staff-api";
import { authorized, uuid } from "./action-support";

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
