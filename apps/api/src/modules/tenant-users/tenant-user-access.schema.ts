import { z } from "zod";

import { studentUsernameSchema } from "../users/user-identity.schema.js";

export const tenantUserRoleChangeSchema = z.discriminatedUnion("role", [
  z.object({ role: z.literal("STUDENT"), username: studentUsernameSchema }).strict(),
  z.object({ role: z.literal("SCHOOL_ADMIN") }).strict(),
  z.object({ role: z.literal("TEACHER"), displayName: z.string().trim().min(1).max(100).optional() }).strict(),
]);
