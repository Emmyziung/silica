import { z } from "zod";

import { academicIdSchema, academicNameSchema } from "../academic.schema.js";

export function isAcademicMark(value: number): boolean {
  return value >= 0 && value <= 100 && /^\d+(?:\.\d{1,2})?$/u.test(String(value));
}

export function markInHundredths(value: number): number {
  return Math.round(value * 100);
}

const markSchema = z.number().refine(isAcademicMark, "Use a mark from 0 to 100 with at most two decimal places.");
const componentKeySchema = z.string().min(1).max(64).regex(/^[a-z][a-z0-9_-]*$/u);
const componentSchema = z.strictObject({
  key: componentKeySchema,
  name: academicNameSchema,
  maximum: markSchema.refine((value) => value > 0, "A component maximum must be greater than zero."),
});

const assessmentFields = {
  components: z.array(componentSchema).min(1).max(100).superRefine((components, context) => {
    if (new Set(components.map(({ key }) => key)).size !== components.length) {
      context.addIssue({ code: "custom", message: "Assessment component keys must be unique." });
    }
    if (components.reduce((sum, { maximum }) => sum + markInHundredths(maximum), 0) !== 10_000) {
      context.addIssue({ code: "custom", message: "Assessment component maximums must add up to 100." });
    }
  }),
};

const bandSchema = z.strictObject({ label: z.string().trim().min(1).max(32), minimum: markSchema });
const gradingFields = {
  passMark: markSchema,
  bands: z.array(bandSchema).min(1).max(100).superRefine((bands, context) => {
    const minimums = new Set(bands.map(({ minimum }) => markInHundredths(minimum)));
    const labels = new Set(bands.map(({ label }) => label.toLowerCase()));
    if (!minimums.has(0) || minimums.size !== bands.length || labels.size !== bands.length) {
      context.addIssue({ code: "custom", message: "Use unique grade labels and cutoffs, with one cutoff at zero." });
    }
  }),
};

export const assessmentDefinitionSchema = z.strictObject(assessmentFields);
export const gradingDefinitionSchema = z.strictObject(gradingFields);
export const assessmentSchemeSchema = assessmentDefinitionSchema.extend({ name: academicNameSchema });
export const gradingSchemeSchema = gradingDefinitionSchema.extend({ name: academicNameSchema });

export const gradingConfigurationSchema = z.strictObject({
  classId: academicIdSchema.nullable().default(null),
  subjectId: academicIdSchema.nullable().default(null),
  assessmentSchemeId: academicIdSchema.nullable(),
  gradingSchemeId: academicIdSchema.nullable(),
}).refine(({ classId, subjectId, assessmentSchemeId, gradingSchemeId }) =>
  classId !== null || subjectId !== null || (assessmentSchemeId !== null && gradingSchemeId !== null),
  "The school default requires both schemes.");

export const gradingOfferingSchema = z.strictObject({
  classId: academicIdSchema,
  subjectId: academicIdSchema,
});

export const academicScoresSchema = z.array(z.strictObject({ componentKey: componentKeySchema, score: markSchema })).max(100);

export const gradingPreviewSchema = gradingOfferingSchema.extend({ scores: academicScoresSchema });

export type AssessmentDefinition = z.infer<typeof assessmentDefinitionSchema>;
export type GradingDefinition = z.infer<typeof gradingDefinitionSchema>;
export type AcademicSchemeInput = z.infer<typeof assessmentSchemeSchema> | z.infer<typeof gradingSchemeSchema>;
export type GradingConfigurationInput = z.infer<typeof gradingConfigurationSchema>;
export type GradingOffering = z.infer<typeof gradingOfferingSchema>;
export type GradingPreviewInput = z.infer<typeof gradingPreviewSchema>;
