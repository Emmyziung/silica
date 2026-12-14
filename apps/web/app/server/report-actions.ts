"use server";

import { revalidatePath } from "next/cache";
import { reportClassPath } from "../staff/classes/report-api";
import { authorized, field, invalid, uuid } from "./action-support";

function reviewVersion(value: string) {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/u.test(value)) invalid("Reload the report before continuing.");
  return value;
}

function refreshReports(classId: string, enrollmentId?: string) {
  revalidatePath(`/staff/classes/${classId}`);
  if (enrollmentId) revalidatePath(`/staff/classes/${classId}/students/${enrollmentId}`);
  else revalidatePath("/staff/classes/[classId]/students/[enrollmentId]", "page");
  revalidatePath("/staff/results", "layout");
  revalidatePath("/staff");
}

export async function submitReport(termId: string, classId: string, enrollmentId: string, version: string) {
  return authorized("staff", "portal", async (api) => {
    await api.write(`${reportClassPath(uuid(termId), uuid(classId))}/${uuid(enrollmentId)}/send`, "POST", { version: reviewVersion(version) });
    refreshReports(classId, enrollmentId);
  });
}

export async function approveReport(termId: string, classId: string, enrollmentId: string, version: string) {
  return authorized("staff", "admin", async (api) => {
    await api.write(`${reportClassPath(uuid(termId), uuid(classId))}/${uuid(enrollmentId)}/approve`, "POST", { version: reviewVersion(version) });
    refreshReports(classId, enrollmentId);
  });
}

export async function rejectReport(termId: string, classId: string, enrollmentId: string, version: string, form: FormData) {
  return authorized("staff", "admin", async (api) => {
    const offeringIds = form.getAll("offeringId").map(uuid);
    if (!offeringIds.length || offeringIds.length > 100) invalid("Choose the subjects that need correction.");
    await api.write(`${reportClassPath(uuid(termId), uuid(classId))}/${uuid(enrollmentId)}/reject`, "POST", {
      version: reviewVersion(version), reason: field(form.get("reason"), 500, "Reason").trim(), offeringIds,
    });
    refreshReports(classId, enrollmentId);
  });
}

export async function approveAllReports(termId: string, classId: string, version: string) {
  return authorized("staff", "admin", async (api) => {
    await api.write(reportClassPath(uuid(termId), uuid(classId)) + "/approve-all", "POST", { version: reviewVersion(version) });
    refreshReports(classId);
  });
}

export async function setClassReviewPolicy(required: boolean) {
  return authorized("staff", "admin", async (api) => {
    if (typeof required !== "boolean") invalid("Select a report review workflow.");
    await api.write("academic/result-entry/review-policy", "PUT", { classReviewRequired: required });
    revalidatePath("/staff/results");
  });
}
