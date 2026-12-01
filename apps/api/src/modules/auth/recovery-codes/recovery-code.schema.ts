import { z } from "zod";

import { mfaFlowProofSchema } from "../mfa/mfa-flow.schema.js";

const legacyCode = /^(?:[A-F0-9]{8}-){4}[A-F0-9]{8}$/u;
const wordCode = /^(?:[a-z]{3,8} ){14}[a-z]{3,8}$/u;

export const recoveryCodeSchema = z.string().max(160).trim()
  .transform((value) => value.includes("-") ? value.toUpperCase() : value.toLowerCase().replace(/\s+/gu, " "))
  .refine((value) => legacyCode.test(value) || wordCode.test(value), "The recovery code is malformed.");

export const recoveryCodeVerificationSchema = z
  .object({
    flow: mfaFlowProofSchema,
    code: recoveryCodeSchema,
  })
  .strict();
