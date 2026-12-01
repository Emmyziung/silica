import { z } from "zod";

import { academicIdSchema, academicNameSchema } from "../academic.schema.js";
import { userEmailSchema } from "../../users/user-identity.schema.js";

export const studentProfileSchema = z.strictObject({
  admissionNumber: z.string().trim().min(1).max(64),
  firstName: academicNameSchema,
  middleName: academicNameSchema.nullable().optional(),
  lastName: academicNameSchema,
  parentEmail: userEmailSchema.nullable().optional(),
  userId: academicIdSchema.nullable().optional(),
});

export const studentCreationSchema = studentProfileSchema.extend({ admissionNumber: studentProfileSchema.shape.admissionNumber.optional() });

export const studentUpdateSchema = studentProfileSchema.partial()
  .refine((input) => Object.keys(input).length > 0);

export type StudentProfileInput = z.infer<typeof studentProfileSchema>;
export type StudentCreationInput = z.infer<typeof studentCreationSchema>;
export type StudentProfileUpdate = z.infer<typeof studentUpdateSchema>;
