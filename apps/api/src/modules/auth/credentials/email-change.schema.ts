import { z } from "zod";

import { userEmailSchema } from "../../users/user-identity.schema.js";
import { EMAIL_OWNERSHIP_CODE_DIGITS } from "../challenges/authentication-challenge.constants.js";
import { passwordProofSchema } from "../password/password.schema.js";

export const startEmailChangeSchema = z.object({
  currentPassword: passwordProofSchema,
  newEmail: userEmailSchema,
}).strict();

export const confirmEmailChangeSchema = z.object({
  newEmail: userEmailSchema,
  flowId: z.uuid(),
  flowToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
  challengeId: z.uuid(),
  code: z.string().length(EMAIL_OWNERSHIP_CODE_DIGITS).regex(/^[0-9]+$/u),
}).strict();
