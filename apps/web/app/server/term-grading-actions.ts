"use server";

import { revalidatePath } from "next/cache";
import { termPath, type GradingConfiguration, type Score } from "../staff/staff-api";
import type { EffectiveRules, GradingOffering, GradingSelection, ResultPreview } from "../staff/(workspace)/setup/term-grading-data";
import { authorized, invalid, uuid } from "./action-support";

const termRoute = (id: string) => termPath(uuid(id));
const optionalId = (id: string | null) => id === null ? null : uuid(id);

export async function saveTermGrading(termId: string, selection: GradingSelection) {
  return authorized("staff", "admin", async (api) => {
    const body = {
      classId: optionalId(selection.classId),
      subjectId: optionalId(selection.subjectId),
      assessmentSchemeId: optionalId(selection.assessmentSchemeId),
      gradingSchemeId: optionalId(selection.gradingSchemeId),
    };
    if (!body.classId && !body.subjectId && (!body.assessmentSchemeId || !body.gradingSchemeId)) {
      invalid("Select both school-wide schemes.");
    }
    const result = await api.write<GradingConfiguration | null>(termRoute(termId) + "/grading-configuration", "PUT", body);
    revalidatePath("/staff/setup");
    return result;
  });
}

export async function getEffectiveRules(termId: string, offering: Pick<GradingOffering, "classId" | "subjectId">) {
  return authorized("staff", "admin", (api) => {
    const query = new URLSearchParams({ classId: uuid(offering.classId), subjectId: uuid(offering.subjectId) });
    return api.get<EffectiveRules>(termRoute(termId) + "/grading-configuration/effective?" + query);
  });
}

export async function previewTermResult(termId: string, offering: Pick<GradingOffering, "classId" | "subjectId">, scores: Score[]) {
  return authorized("staff", "admin", (api) => api.write<ResultPreview>(termRoute(termId) + "/grading-preview", "POST", {
    classId: uuid(offering.classId), subjectId: uuid(offering.subjectId), scores,
  }));
}
