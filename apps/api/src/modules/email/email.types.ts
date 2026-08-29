import { z } from "zod";

export const emailTemplateModelSchema = z.record(z.string(), z.json());

export type EmailTemplateModel = z.infer<typeof emailTemplateModelSchema>;

export interface EmailTemplateMessage {
  outboxId: string;
  kind: string;
  recipientEmail: string;
  templateAlias: string;
  templateModel: EmailTemplateModel;
}

export interface EmailDeliveryReceipt {
  providerMessageId: string;
}

export interface EmailProvider {
  sendTemplate(message: EmailTemplateMessage): Promise<EmailDeliveryReceipt>;
}
