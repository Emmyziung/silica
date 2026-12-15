"use server";

import { revalidatePath } from "next/cache";
import { termPath } from "../staff/staff-api";
import { authorized, uuid } from "./action-support";

type Selection = { classIds: string[]; subjects: { subjectId: string; optional: boolean }[] };
export type BulkSubjectsPreview = { preview: string; rows: { classId: string; name: string; subjects: {
  subjectId: string; name: string; optional: boolean; action: "ADD" | "PRESENT" | "CONFLICT";
}[] }[] };

export async function previewSubjectsForClasses(term: string, selection: Selection) {
  return authorized("staff", "admin", (api) => api.write<BulkSubjectsPreview>(termPath(uuid(term)) + "/bulk-class-subjects/preview", "POST", selection));
}

export async function addSubjectsToClasses(term: string, selection: Selection, preview: string) {
  return authorized("staff", "admin", async (api) => {
    const result = await api.write<{ added: number }>(termPath(uuid(term)) + "/bulk-class-subjects", "POST", { ...selection, preview });
    revalidatePath("/staff", "layout");
    return result;
  });
}
