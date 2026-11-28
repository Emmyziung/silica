import { z } from "zod";

import { studentUsernameSchema } from "../users/user-identity.schema.js";

export const tenantUserRoleChangeSchema = z.discriminatedUnion("role", [
  z.object({ role: z.literal("STUDENT"), username: studentUsernameSchema }).strict(),
  z.object({ role: z.enum(["SCHOOL_ADMIN", "TEACHER"]) }).strict(),
]);
