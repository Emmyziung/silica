import { z } from "zod";

import { academicIdSchema, academicNameSchema } from "../academic.schema.js";
import { userEmailSchema } from "../../users/user-identity.schema.js";

export const academicStaffUpdateSchema = z.strictObject({ displayName: academicNameSchema });

export const academicStaffCreateSchema = academicStaffUpdateSchema.extend({ userId: academicIdSchema });
export const academicStaffInvitationSchema = academicStaffUpdateSchema.extend({ email: userEmailSchema });

export type AcademicStaffInput = z.infer<typeof academicStaffCreateSchema>;
