import { z } from "zod";

import { academicIdSchema, academicNameSchema } from "../academic.schema.js";

export const studentProfileSchema = z.strictObject({
  admissionNumber: z.string().trim().min(1).max(64),
  firstName: academicNameSchema,
  lastName: academicNameSchema,
  userId: academicIdSchema.nullable().optional(),
});

export const studentUpdateSchema = studentProfileSchema.partial()
  .refine((input) => Object.keys(input).length > 0);

export type StudentProfileInput = z.infer<typeof studentProfileSchema>;
export type StudentProfileUpdate = z.infer<typeof studentUpdateSchema>;
