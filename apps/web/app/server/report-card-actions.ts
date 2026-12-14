"use server";

import { revalidatePath } from "next/cache";
import { cardApi, cardPage, cardStudentPath, classCardPath } from "../report-cards/card-api";
import { authorized, field, invalid, uuid } from "./action-support";

const optionalText = (form: FormData, value: string, limit: number, label: string) => field(form.get(value), limit, label, true).trim();

function refreshReportCards() {
  revalidatePath(cardPage);
  revalidatePath("/parent", "layout");
}

export async function saveReportCardSettings(form: FormData) {
  return authorized("staff", "admin", async (api) => {
    const signatory = (role: string) => ({
      name: optionalText(form, role + "Name", 100, "Signatory name"),
      title: optionalText(form, role + "Title", 100, "Signatory title"),
      signatureLine: form.has(role + "Line"),
    });
    await api.write(cardApi + "/settings", "PUT", {
      address: optionalText(form, "address", 250, "School address"), contact: optionalText(form, "contact", 180, "School contact details"),
      showTeacherComment: form.has("showTeacherComment"), showPrincipalComment: form.has("showPrincipalComment"),
      teacherSignatory: signatory("teacher"), principalSignatory: signatory("principal"), showPosition: form.has("showPosition"),
    });
    refreshReportCards();
  });
}

export async function saveReportCardLogo(form: FormData) {
  return authorized("staff", "admin", async (api) => {
    const logo = form.get("logo");
    if (!(logo instanceof File) || !logo.size || logo.size > 512 * 1024 || !["image/png", "image/jpeg"].includes(logo.type)) {
      invalid("Choose a PNG or JPEG logo no larger than 512 KB.");
    }
    await api.write(cardApi + "/settings/logo", "PUT", logo);
    refreshReportCards();
  });
}

export async function removeReportCardLogo() {
  return authorized("staff", "admin", async (api) => {
    await api.write(cardApi + "/settings/logo", "DELETE", {});
    refreshReportCards();
  });
}

export async function saveReportCardComments(term: string, classId: string, enrollment: string, form: FormData) {
  return authorized("staff", "admin", async (api) => {
    await api.write(cardStudentPath(uuid(term), uuid(classId), uuid(enrollment)) + "/comments", "PUT", {
      teacher: optionalText(form, "teacher", 500, "Class teacher comment"),
      principal: optionalText(form, "principal", 500, "School head comment"),
    });
    refreshReportCards();
  });
}

export async function issueReportCards(term: string, classId: string, enrollment: string | null, preview: string) {
  return authorized("staff", "admin", async (api) => {
    if (!/^[a-f0-9]{64}$/u.test(preview)) invalid("Load the latest report card preview.");
    const termId = uuid(term);
    const classroom = uuid(classId);
    const path = enrollment ? cardStudentPath(termId, classroom, uuid(enrollment)) : classCardPath(termId, classroom);
    await api.write(path + "/issue", "POST", { preview });
    refreshReportCards();
  });
}

export async function prepareClassPrint(term: string, classId: string) {
  return authorized("staff", "portal", (api) =>
    api.write<{ id: string }>(classCardPath(uuid(term), uuid(classId)) + "/batches", "POST", {}));
}
