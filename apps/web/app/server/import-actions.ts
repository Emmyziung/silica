"use server";

import { revalidatePath } from "next/cache";
import { importApi, importPage, type ImportPreview, type ImportRow, type ImportStatus, type ImportTarget } from "../staff/imports/import-types";
import { authorized, invalid, uuid } from "./action-support";

export async function previewImport(target: ImportTarget, rows: ImportRow[]) {
  return authorized("staff", "portal", (api) => api.write<ImportPreview[]>(importApi + "/preview", "POST", { target, rows }));
}

export async function createImport(target: ImportTarget, jobId: string, expectedRows: number) {
  return authorized("staff", "portal", (api) => api.write<{ id: string; status: ImportStatus }>(
    importApi, "POST", { ...target, id: uuid(jobId), expectedRows },
  ));
}

export async function stageImportRows(jobId: string, rows: ImportRow[]) {
  return authorized("staff", "portal", (api) => api.write<{ stagedRows: number }>(
    importApi + "/" + uuid(jobId) + "/rows", "POST", { rows },
  ));
}

export async function setImportState(jobId: string, action: "start" | "retry" | "cancel") {
  return authorized("staff", "portal", async (api) => {
    if (action !== "start" && action !== "retry" && action !== "cancel") invalid("Choose an import action.");
    const id = uuid(jobId);
    const result = await api.write<{ id: string; status: ImportStatus }>(importApi + "/" + id + "/state", "POST", { action });
    revalidatePath(importPage);
    revalidatePath(importPage + "/" + id);
    return result;
  });
}
