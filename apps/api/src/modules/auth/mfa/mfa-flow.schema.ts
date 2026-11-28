import { z } from "zod";

const opaqueTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/u)
  .max(43);

const structuredMfaFlowProofSchema = z
  .object({
    id: z.uuid(),
    token: opaqueTokenSchema,
    bootstrap: z
      .object({
        challengeId: z.uuid(),
        challengeToken: opaqueTokenSchema,
      })
      .strict()
      .optional(),
  })
  .strict();

export const mfaFlowProofSchema = z.preprocess((input) => {
  if (
    typeof input === "object" &&
    input !== null &&
    Object.keys(input).length === 1 &&
    "bootstrapToken" in input &&
    typeof input.bootstrapToken === "string"
  ) {
    const [id, token, challengeId, challengeToken, extra] =
      input.bootstrapToken.split(".");

    if (!extra && id && token && challengeId && challengeToken) {
      return {
        id,
        token,
        bootstrap: { challengeId, challengeToken },
      };
    }
  }

  return input;
}, structuredMfaFlowProofSchema);

export type MfaFlowProof = z.infer<typeof mfaFlowProofSchema>;
