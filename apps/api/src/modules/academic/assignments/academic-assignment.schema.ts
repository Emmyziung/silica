import { z } from "zod";

import { academicIdSchema, pageSchema } from "../academic.schema.js";

export const classTeacherSchema = z.strictObject({ classId: academicIdSchema, staffId: academicIdSchema });

export const subjectOfferingSchema = classTeacherSchema.extend({ subjectId: academicIdSchema });

export const replacementStaffSchema = z.strictObject({ staffId: academicIdSchema });

export const academicAssignmentListSchema = pageSchema.extend({ classId: academicIdSchema.optional() });

export type ClassTeacherInput = z.infer<typeof classTeacherSchema>;
export type SubjectOfferingInput = z.infer<typeof subjectOfferingSchema>;
export type AcademicAssignmentList = z.infer<typeof academicAssignmentListSchema>;
