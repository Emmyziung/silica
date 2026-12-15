import type { Prisma } from "../../generated/prisma/client.js";
import {
  EmailDeliveryStatus,
  EmailOutboxStatus,
  WebhookProcessingStatus,
} from "../../generated/prisma/enums.js";
import { managementDatabase } from "../../infrastructure/database/client.js";

export interface RecordPostmarkWebhookInput {
  eventFingerprint: Buffer;
  eventType: string;
  recipientSuppressed?: boolean;
  outboxId: string | null;
  providerMessageId: string;
  receivedAt: Date;
}

export interface PostmarkWebhookRepository {
  record(
    input: RecordPostmarkWebhookInput,
  ): Promise<{ duplicate: boolean; rejected: boolean }>;
}

interface OutboxWebhookTarget {
  id: string;
  schoolId: string | null;
  userId: string | null;
  kind: string;
  status: EmailOutboxStatus;
  deliveryStatus: EmailDeliveryStatus | null;
  providerMessageId: string | null;
}

interface InsertedWebhookEvent {
  id: string;
}

async function findAndLockOutbox(
  transaction: Prisma.TransactionClient,
  input: RecordPostmarkWebhookInput,
): Promise<OutboxWebhookTarget | undefined> {
  const rows = await transaction.$queryRaw<OutboxWebhookTarget[]>`
    SELECT
      "id",
      "school_id" AS "schoolId",
      "user_id" AS "userId",
      "kind",
      "status",
      "delivery_status" AS "deliveryStatus",
      "provider_message_id" AS "providerMessageId"
    FROM "email_outbox_messages"
    WHERE (
        ${input.outboxId}::uuid IS NOT NULL
        AND "id" = ${input.outboxId}::uuid
      ) OR "provider_message_id" = ${input.providerMessageId}
    ORDER BY CASE WHEN "provider_message_id" = ${input.providerMessageId} THEN 0 ELSE 1 END
    FOR UPDATE
    LIMIT 1
  `;

  return rows[0];
}

export class PrismaPostmarkWebhookRepository
  implements PostmarkWebhookRepository
{
  async record(
    input: RecordPostmarkWebhookInput,
  ): Promise<{ duplicate: boolean; rejected: boolean }> {
    return managementDatabase.$transaction(async (transaction) => {
      const outbox = await findAndLockOutbox(transaction, input);
      const rejected = Boolean(
        outbox && ((outbox.providerMessageId && outbox.providerMessageId !== input.providerMessageId) ||
          (input.outboxId && outbox.id !== input.outboxId)),
      );
      const inserted = await transaction.$queryRaw<InsertedWebhookEvent[]>`
        INSERT INTO "email_webhook_events" (
          "outbox_message_id",
          "event_fingerprint",
          "event_type",
          "provider_message_id",
          "status",
          "received_at",
          "processed_at"
        ) VALUES (
          ${rejected ? null : (outbox?.id ?? null)}::uuid,
          ${input.eventFingerprint},
          ${input.eventType},
          ${input.providerMessageId},
          ${rejected ? WebhookProcessingStatus.REJECTED : WebhookProcessingStatus.PROCESSED}::"webhook_processing_status",
          ${input.receivedAt},
          ${input.receivedAt}
        )
        ON CONFLICT ("event_fingerprint") DO NOTHING
        RETURNING "id"
      `;

      if (!inserted[0]) {
        return { duplicate: true, rejected: false };
      }

      if (outbox && !rejected) {
        const nextDelivery = input.recipientSuppressed || input.eventType === "SpamComplaint" ? EmailDeliveryStatus.SUPPRESSED :
          input.eventType === "Bounce" ? EmailDeliveryStatus.BOUNCED : EmailDeliveryStatus.DELIVERED;
        const priority = { DELIVERED: 1, BOUNCED: 2, SUPPRESSED: 3 };
        const deliveryStatus = !outbox.deliveryStatus || priority[nextDelivery] > priority[outbox.deliveryStatus] ?
          nextDelivery : outbox.deliveryStatus;
        const reconcileSend = outbox.status !== EmailOutboxStatus.DEAD_LETTER && outbox.status !== EmailOutboxStatus.SENT;
        if (reconcileSend || deliveryStatus !== outbox.deliveryStatus) {
          await transaction.emailOutboxMessage.update({
            where: { id: outbox.id },
            data: { deliveryStatus, providerMessageId: input.providerMessageId, updatedAt: input.receivedAt,
              ...(reconcileSend ? { status: EmailOutboxStatus.SENT, processingStartedAt: null, sentAt: input.receivedAt, lastErrorCode: null } : {}) },
          });
        }
      }

      if (outbox && !rejected && input.eventType !== "Delivery") {
        await transaction.securityEvent.create({
          data: {
            schoolId: outbox.schoolId,
            subjectUserId: outbox.userId,
            eventType:
              input.eventType === "Bounce"
                ? "email.delivery_bounced"
                : "email.spam_complaint_received",
            outcome: "RECEIVED",
            metadata: { outboxKind: outbox.kind },
            createdAt: input.receivedAt,
          },
        });
      }

      return { duplicate: false, rejected };
    });
  }
}

export const postmarkWebhookRepository =
  new PrismaPostmarkWebhookRepository();
