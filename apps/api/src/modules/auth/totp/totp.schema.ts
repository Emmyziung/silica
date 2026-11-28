import { z } from "zod";

import { mfaFlowProofSchema } from "../mfa/mfa-flow.schema.js";

export const totpFlowRequestSchema = z
  .object({
    flow: mfaFlowProofSchema,
    code: z.string().regex(/^\d{6}$/u),
  })
  .strict();

export const totpEnrollmentRequestSchema = z
  .object({ flow: mfaFlowProofSchema })
  .strict();
