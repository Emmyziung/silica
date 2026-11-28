import { z } from "zod";

import { academicIdSchema, academicNameSchema, pageSchema } from "../academic.schema.js";

export const academicPeriodSchema = z.strictObject({
  name: academicNameSchema,
  startsOn: z.iso.date(),
  endsOn: z.iso.date(),
});

export const academicPeriodUpdateSchema = academicPeriodSchema.partial()
  .refine((input) => Object.keys(input).length > 0);

export const academicTermSchema = academicPeriodSchema.extend({ academicSessionId: academicIdSchema });

export const academicTermListSchema = pageSchema.extend({ academicSessionId: academicIdSchema.optional() });

export type AcademicPeriodInput = z.infer<typeof academicPeriodSchema>;
export type AcademicPeriodUpdate = z.infer<typeof academicPeriodUpdateSchema>;
export type AcademicTermInput = z.infer<typeof academicTermSchema>;
export type AcademicTermList = z.infer<typeof academicTermListSchema>;
