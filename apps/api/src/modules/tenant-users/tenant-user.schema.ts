import { z } from "zod";

import { UserRole } from "../../generated/prisma/enums.js";
import { passwordSchema } from "../auth/password/password.schema.js";
import {
  studentUsernameSchema,
  userEmailSchema,
} from "../users/user-identity.schema.js";

const tenantRoleSchema = z.enum([
  UserRole.SCHOOL_ADMIN,
  UserRole.TEACHER,
  UserRole.STUDENT,
]);

export const createTenantUserSchema = z
  .object({
    email: userEmailSchema,
    role: tenantRoleSchema,
    username: studentUsernameSchema.optional(),
  })
  .strict()
  .superRefine((input, context) => {
    if (input.role === UserRole.STUDENT && !input.username) {
      context.addIssue({
        code: "custom",
        path: ["username"],
        message: "is required for a student",
      });
    }

    if (input.role !== UserRole.STUDENT && input.username !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["username"],
        message: "is permitted only for a student",
      });
    }
  });

export const guardianInvitationSchema = z.strictObject({ email: userEmailSchema, role: z.literal(UserRole.GUARDIAN) });

export const tenantAdministratorContextSchema = z
  .object({
    actorUserId: z.uuid(),
    schoolId: z.uuid(),
    sessionId: z.uuid(),
  })
  .strict();

export const accountActivationSchema = z
  .object({
    challengeId: z.uuid(),
    challengeSecret: z.string(),
    flowId: z.uuid(),
    flowToken: z.string(),
    password: passwordSchema,
  })
  .strict();

export type CreateTenantUserInput = z.infer<typeof createTenantUserSchema>;
