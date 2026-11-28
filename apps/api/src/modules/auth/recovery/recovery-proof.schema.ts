import { z } from "zod";

import { authenticationResponseSchema } from "../passkeys/passkey.schema.js";
import { passwordSchema } from "../password/password.schema.js";
import { recoveryCodeSchema } from "../recovery-codes/recovery-code.schema.js";

const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
export const recoveryEmailProofSchema = z.object({
  flowId: z.uuid(),
  flowToken: tokenSchema,
  challengeId: z.uuid(),
  challengeSecret: tokenSchema,
}).strict();

export const passwordResetSchema = recoveryEmailProofSchema.extend({ password: passwordSchema });

const adminRecoveryFactorSchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("PASSKEY"), challengeId: z.uuid(), response: authenticationResponseSchema }).strict(),
  z.object({ method: z.literal("TOTP"), code: z.string().regex(/^\d{6}$/u) }).strict(),
  z.object({ method: z.literal("RECOVERY_CODE"), code: recoveryCodeSchema }).strict(),
]);

export const administratorResetSchema = passwordResetSchema.extend({ factor: adminRecoveryFactorSchema });

export type RecoveryEmailProof = z.infer<typeof recoveryEmailProofSchema>;
export type AdminRecoveryFactor = z.infer<typeof adminRecoveryFactorSchema>;
