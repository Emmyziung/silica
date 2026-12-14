import type { GradingConfiguration } from "../../staff-api";
import type { AssessmentDefinition, GradingDefinition } from "./scheme-data";

export type GradingScope = Pick<GradingConfiguration, "classId" | "subjectId">;
export type GradingSelection = Omit<GradingConfiguration, "id">;
export type GradingOffering = { id: string; classId: string; subjectId: string };
export type RuleSource = "SCHOOL" | "CLASS" | "SUBJECT" | "CLASS_SUBJECT";
export type EffectiveRules = {
  offeringId: string;
  assessment: AssessmentDefinition & { id: string; source: RuleSource };
  grading: GradingDefinition & { id: string; source: RuleSource };
};
export type ResultPreview = {
  rules: EffectiveRules;
  result: { status: "COMPLETE" | "INCOMPLETE"; total: number | null; grade: string | null; passed: boolean | null; missingComponents: string[] };
};
