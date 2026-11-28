import { z } from "zod";

import { academicIdSchema, pageSchema } from "../academic.schema.js";

export const transferEnrollmentSchema = z.strictObject({ classId: academicIdSchema });

export const createEnrollmentSchema = transferEnrollmentSchema.extend({ studentId: academicIdSchema });

export const enrollmentListSchema = pageSchema.extend({
  classId: academicIdSchema.optional(), studentId: academicIdSchema.optional(),
});

export type EnrollmentInput = z.infer<typeof createEnrollmentSchema>;
export type EnrollmentList = z.infer<typeof enrollmentListSchema>;
