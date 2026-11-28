import { z } from "zod";

import { mfaFlowProofSchema } from "../mfa/mfa-flow.schema.js";

export const recoveryCodeVerificationSchema = z
  .object({
    flow: mfaFlowProofSchema,
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^(?:[A-F0-9]{8}-){4}[A-F0-9]{8}$/u),
  })
  .strict();
