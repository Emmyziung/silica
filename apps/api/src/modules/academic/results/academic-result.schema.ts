import type { z } from "zod";

import { academicScoresSchema } from "../grading/academic-grading.schema.js";
import { academicResultActionSchema } from "./academic-result-lifecycle.schema.js";

export const academicResultWriteSchema = academicResultActionSchema.extend({
  scores: academicScoresSchema,
});

export type AcademicResultWrite = z.infer<typeof academicResultWriteSchema>;
