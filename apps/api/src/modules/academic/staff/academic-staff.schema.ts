import { z } from "zod";

import { academicIdSchema, academicNameSchema } from "../academic.schema.js";

export const academicStaffUpdateSchema = z.strictObject({ displayName: academicNameSchema });

export const academicStaffCreateSchema = academicStaffUpdateSchema.extend({ userId: academicIdSchema });

export type AcademicStaffInput = z.infer<typeof academicStaffCreateSchema>;
