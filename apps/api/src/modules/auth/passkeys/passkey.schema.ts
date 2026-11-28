import { z } from "zod";

import { mfaFlowProofSchema } from "../mfa/mfa-flow.schema.js";

const base64urlSchema = z
  .string()
  .min(1)
  .max(90_000)
  .regex(/^[A-Za-z0-9_-]+$/u);
const authenticatorAttachmentSchema = z
  .enum(["cross-platform", "platform"])
  .optional();
const clientExtensionResultsSchema = z.record(z.string(), z.unknown());

const registrationResponseSchema = z
  .object({
    id: base64urlSchema.max(2_048),
    rawId: base64urlSchema.max(2_048),
    type: z.literal("public-key"),
    authenticatorAttachment: authenticatorAttachmentSchema,
    clientExtensionResults: clientExtensionResultsSchema,
    response: z
      .object({
        clientDataJSON: base64urlSchema.max(16_384),
        attestationObject: base64urlSchema,
        transports: z
          .array(
            z.enum([
              "ble",
              "cable",
              "hybrid",
              "internal",
              "nfc",
              "smart-card",
              "usb",
            ]),
          )
          .max(7)
          .optional(),
        authenticatorData: base64urlSchema.max(16_384).optional(),
        publicKey: base64urlSchema.max(16_384).optional(),
        publicKeyAlgorithm: z.number().int().optional(),
      })
      .passthrough(),
  })
  .strict();

export const authenticationResponseSchema = z
  .object({
    id: base64urlSchema.max(2_048),
    rawId: base64urlSchema.max(2_048),
    type: z.literal("public-key"),
    authenticatorAttachment: authenticatorAttachmentSchema,
    clientExtensionResults: clientExtensionResultsSchema,
    response: z
      .object({
        clientDataJSON: base64urlSchema.max(16_384),
        authenticatorData: base64urlSchema.max(16_384),
        signature: base64urlSchema.max(16_384),
        userHandle: base64urlSchema.max(256).nullable().optional(),
      })
      .strict(),
  })
  .strict();

export type ParsedAuthenticationResponse = z.infer<typeof authenticationResponseSchema>;

export const passkeyRegistrationOptionsSchema = z
  .object({
    flow: mfaFlowProofSchema,
    name: z.string().trim().min(1).max(80),
  })
  .strict();

export const passkeyRegistrationVerificationSchema = z
  .object({
    flow: mfaFlowProofSchema,
    challengeId: z.uuid(),
    name: z.string().trim().min(1).max(80),
    response: registrationResponseSchema,
  })
  .strict();

export const passkeyAuthenticationOptionsSchema = z
  .object({ flow: mfaFlowProofSchema })
  .strict();

export const passkeyAuthenticationVerificationSchema = z
  .object({
    flow: mfaFlowProofSchema,
    challengeId: z.uuid(),
    response: authenticationResponseSchema,
  })
  .strict();
