import { z } from "zod";

import { academicIdSchema, pageSchema } from "../academic.schema.js";

export const academicResultTargetSchema = z.strictObject({
  termId: academicIdSchema,
  offeringId: academicIdSchema,
  enrollmentId: academicIdSchema,
});

export const academicResultActionSchema = z.strictObject({
  revision: z.number().int().min(0).max(2_147_483_646),
});

export const academicResultCorrectionSchema = academicResultActionSchema.extend({
  reason: z.string().trim().min(1).max(500),
});

export const academicReviewPolicySchema = z.strictObject({ classReviewRequired: z.boolean() });

export const academicResultCutoffSchema = z.strictObject({ teacherEntryClosesAt: z.iso.datetime({ offset: true }) });

export const academicResultQueueSchema = pageSchema.extend({
  kind: z.enum(["results", "corrections"]).default("results"),
  status: z.enum(["DRAFT", "SUBMITTED", "APPROVED", "PUBLISHED"]).optional(),
}).refine(({ kind, status }) => kind === "results" || status === undefined);
