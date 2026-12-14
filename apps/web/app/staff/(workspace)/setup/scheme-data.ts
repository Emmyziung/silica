import type { AssessmentComponent } from "../../staff-api";

export type GradeBand = { label: string; minimum: number };
export type AssessmentDefinition = { name: string; components: AssessmentComponent[] };
export type GradingDefinition = { name: string; passMark: number; bands: GradeBand[] };
export type SchemeMetadata = { id: string; publishedAt: string | null };
export type AssessmentScheme = AssessmentDefinition & SchemeMetadata;
export type GradingScheme = GradingDefinition & SchemeMetadata;
export type SchemeInput =
  | { kind: "assessment"; definition: AssessmentDefinition }
  | { kind: "grading"; definition: GradingDefinition };
export type SchemeKind = SchemeInput["kind"];

export const schemePath = (kind: SchemeKind) => `academic/${kind}-schemes`;
