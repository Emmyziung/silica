"use server";

import { revalidatePath } from "next/cache";
import { authorized, field, uuid } from "./action-support";

export type ResultFilterSelection = {
  termId: string; queue: "results" | "reports" | "corrections"; status: string;
  classId?: string; subjectId?: string;
};
export type SavedResultFilter = { id: string; name: string; filters: ResultFilterSelection };

function refreshResults() {
  revalidatePath("/staff");
  revalidatePath("/staff/results");
}

export async function saveResultFilter(filters: ResultFilterSelection, name: string) {
  return authorized("staff", "portal", async (api) => {
    await api.write("academic/result-filters", "POST", { name: field(name, 80, "Filter name").trim(), filters });
    refreshResults();
  });
}

export async function renameResultFilter(id: string, name: string) {
  return authorized("staff", "portal", async (api) => {
    await api.write("academic/result-filters/" + uuid(id), "PATCH", { name: field(name, 80, "Filter name").trim() });
    refreshResults();
  });
}

export async function removeResultFilter(id: string) {
  return authorized("staff", "portal", async (api) => {
    await api.write("academic/result-filters/" + uuid(id), "DELETE", {});
    refreshResults();
  });
}
