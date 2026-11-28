import { z } from "zod";

import { academicScoresSchema } from "../grading/academic-grading.schema.js";

export const academicResultWriteSchema = z.strictObject({
  revision: z.number().int().min(0).max(2_147_483_646),
  scores: academicScoresSchema,
});

export type AcademicResultWrite = z.infer<typeof academicResultWriteSchema>;
