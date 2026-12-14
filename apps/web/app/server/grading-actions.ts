"use server";

import { revalidatePath } from "next/cache";
import { schemePath, type AssessmentScheme, type GradingScheme, type SchemeInput, type SchemeKind } from "../staff/(workspace)/setup/scheme-data";
import { authorized, field, invalid, uuid } from "./action-support";

function schemeRoute(kind: SchemeKind) {
  if (kind !== "assessment" && kind !== "grading") invalid("Select an assessment or grading scheme.");
  return schemePath(kind);
}

export async function saveScheme(input: SchemeInput, id?: string) {
  return authorized("staff", "admin", async (api) => {
    const path = schemeRoute(input.kind);
    const definition = { ...input.definition, name: field(input.definition.name, 100, "Scheme name").trim() };
    const scheme = await api.write<AssessmentScheme | GradingScheme>(
      id ? path + "/" + uuid(id) : path, id ? "PUT" : "POST", definition,
    );
    revalidatePath("/staff/setup");
    return scheme;
  });
}

export async function publishScheme(kind: SchemeKind, id: string) {
  return authorized("staff", "admin", async (api) => {
    const scheme = await api.write<AssessmentScheme | GradingScheme>(schemeRoute(kind) + "/" + uuid(id) + "/publish", "POST", {});
    revalidatePath("/staff/setup");
    return scheme;
  });
}

export async function copyPublishedScheme(kind: SchemeKind, id: string) {
  return authorized("staff", "admin", async (api) => {
    const path = schemeRoute(kind);
    const source = await api.get<AssessmentScheme | GradingScheme>(path + "/" + uuid(id));
    if (!source.publishedAt) invalid("Publish this scheme before creating a new version.");
    const name = `${source.name.slice(0, 91).trimEnd()} (copy)`;
    const definition = "components" in source
      ? { name, components: source.components }
      : { name, passMark: source.passMark, bands: source.bands };
    const draft = await api.write<AssessmentScheme | GradingScheme>(path, "POST", definition);
    revalidatePath("/staff/setup");
    return draft;
  });
}
