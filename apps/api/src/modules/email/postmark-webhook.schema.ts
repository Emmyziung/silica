import { z } from "zod";

export const postmarkWebhookSchema = z
  .object({
    RecordType: z.enum(["Bounce", "Delivery", "SpamComplaint"]),
    Inactive: z.boolean().optional(),
    TypeCode: z.number().int().optional(),
    MessageID: z.string().trim().min(1).max(160),
    Metadata: z
      .object({
        outboxId: z.uuid().optional(),
        kind: z.string().trim().min(1).max(64).optional(),
      })
      .catchall(z.json())
      .optional(),
  })
  .catchall(z.json());

export type PostmarkWebhook = z.infer<typeof postmarkWebhookSchema>;
