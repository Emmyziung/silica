import { createHash } from "node:crypto";

import type { Prisma } from "../../generated/prisma/client.js";
import {
  EmailOutboxStatus,
  EmailOutboxKind,
} from "../../generated/prisma/enums.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import {
  EMAIL_OUTBOX_LEASE_MILLISECONDS,
  EMAIL_OUTBOX_MAX_ATTEMPTS,
  type TerminalEmailOutboxStatus,
} from "./email-outbox.constants.js";
import type { ProtectedEmailTemplateModel } from "./email-outbox.crypto.js";

const GLOBAL_COST_POLICY = "email_global_cost_hourly";
const GLOBAL_COST_KEY = createHash("sha256")
  .update("silica-email-provider-global-cost-v1", "utf8")
  .digest();
const GLOBAL_COST_LOCK_ID = 6_718_164_901_779_201_003n;

export interface EnqueueEmailInput extends ProtectedEmailTemplateModel {
  id: string;
  schoolId: string | null;
  userId: string | null;
  kind: EmailOutboxKind;
  recipientEmail: string;
  templateAlias: string;
  createdAt: Date;
}

export interface ClaimedEmailMessage extends EnqueueEmailInput {
  attemptCount: number;
}

export type ClaimEmailResult =
  | { status: "CLAIMED"; message: ClaimedEmailMessage }
  | { status: "COST_LIMIT_REACHED" }
  | { status: "EMPTY" };

export interface FailClaimedEmailInput {
  id: string;
  errorCode: string;
  failedAt: Date;
  nextAttemptAt: Date;
  permanent: boolean;
}

export interface EmailOutboxRepository {
  enqueue(
    input: EnqueueEmailInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<void>;
  claimNext(input: {
    claimedAt: Date;
    globalHourlyLimit: number;
  }): Promise<ClaimEmailResult>;
  markSent(input: {
    id: string;
    providerMessageId: string;
    sentAt: Date;
  }): Promise<void>;
  markFailed(input: FailClaimedEmailInput): Promise<TerminalEmailOutboxStatus>;
}

interface LockedCostBucket {
  attemptCount: number;
}

interface ClaimableOutboxRow {
  id: string;
  schoolId: string | null;
  userId: string | null;
  kind: EmailOutboxKind;
  recipientEmail: string;
  templateAlias: string;
  encryptedTemplateModel: Uint8Array;
  encryptionNonce: Uint8Array;
  encryptionTag: Uint8Array;
  encryptionKeyVersion: string;
  attemptCount: number;
  createdAt: Date;
}

interface LockedOutboxAttempt {
  attemptCount: number;
}

function startOfUtcHour(date: Date): Date {
  return new Date(Math.floor(date.getTime() / 3_600_000) * 3_600_000);
}

export async function enqueueEmailBatch(transaction: Prisma.TransactionClient, inputs: EnqueueEmailInput[]) {
  await transaction.emailOutboxMessage.createMany({
    data: inputs.map((input) => ({
      ...input,
      encryptedTemplateModel: Uint8Array.from(input.encryptedTemplateModel),
      encryptionNonce: Uint8Array.from(input.encryptionNonce),
      encryptionTag: Uint8Array.from(input.encryptionTag),
      updatedAt: input.createdAt,
      nextAttemptAt: input.createdAt,
    })),
  });
}

async function reclaimExpiredLeases(
  transaction: Prisma.TransactionClient,
  claimedAt: Date,
): Promise<void> {
  const leaseExpiredBefore = new Date(
    claimedAt.getTime() - EMAIL_OUTBOX_LEASE_MILLISECONDS,
  );

  await transaction.$executeRaw`
    UPDATE "email_outbox_messages"
       SET "status" = CASE
               WHEN "attempt_count" >= ${EMAIL_OUTBOX_MAX_ATTEMPTS}
                   THEN 'DEAD_LETTER'::"email_outbox_status"
               ELSE 'FAILED'::"email_outbox_status"
           END,
           "processing_started_at" = NULL,
           "next_attempt_at" = ${claimedAt},
           "last_error_code" = 'OUTBOX_LEASE_EXPIRED',
           "updated_at" = ${claimedAt}
     WHERE "status" = 'PROCESSING'
       AND "processing_started_at" < ${leaseExpiredBefore}
  `;
}

async function reserveGlobalProviderCost(
  transaction: Prisma.TransactionClient,
  claimedAt: Date,
  limit: number,
): Promise<boolean> {
  const windowStartedAt = startOfUtcHour(claimedAt);

  await transaction.$executeRaw`
    SELECT pg_advisory_xact_lock(${GLOBAL_COST_LOCK_ID})
  `;
  await transaction.$executeRaw`
    INSERT INTO "rate_limit_buckets" (
        "school_id",
        "policy",
        "key_digest",
        "window_started_at",
        "attempt_count",
        "updated_at"
    ) VALUES (
        NULL,
        ${GLOBAL_COST_POLICY},
        ${GLOBAL_COST_KEY},
        ${windowStartedAt},
        0,
        ${claimedAt}
    )
    ON CONFLICT ("policy", "key_digest", "window_started_at") DO NOTHING
  `;
  const buckets = await transaction.$queryRaw<LockedCostBucket[]>`
    SELECT "attempt_count" AS "attemptCount"
      FROM "rate_limit_buckets"
     WHERE "policy" = ${GLOBAL_COST_POLICY}
       AND "key_digest" = ${GLOBAL_COST_KEY}
       AND "window_started_at" = ${windowStartedAt}
     FOR UPDATE
  `;
  const bucket = buckets[0];

  if (!bucket || bucket.attemptCount >= limit) {
    return false;
  }

  await transaction.rateLimitBucket.update({
    where: {
      policy_keyDigest_windowStartedAt: {
        policy: GLOBAL_COST_POLICY,
        keyDigest: GLOBAL_COST_KEY,
        windowStartedAt,
      },
    },
    data: {
      attemptCount: { increment: 1 },
      updatedAt: claimedAt,
    },
  });

  return true;
}

export async function lockReportNoticeDelivery(transaction: Prisma.TransactionClient, messageId: string) {
  await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('silica:report-notice:' || ${messageId}::uuid::text, 0))`;
}

async function claimNextEmail(
  transaction: Prisma.TransactionClient,
  input: { claimedAt: Date; globalHourlyLimit: number },
): Promise<ClaimEmailResult> {
  await reclaimExpiredLeases(transaction, input.claimedAt);

  const rows = await transaction.$queryRaw<ClaimableOutboxRow[]>`
    SELECT
      "id",
      "school_id" AS "schoolId",
      "user_id" AS "userId",
      "kind",
      "recipient_email" AS "recipientEmail",
      "template_alias" AS "templateAlias",
      "encrypted_template_model" AS "encryptedTemplateModel",
      "encryption_nonce" AS "encryptionNonce",
      "encryption_tag" AS "encryptionTag",
      "encryption_key_version" AS "encryptionKeyVersion",
      "attempt_count" AS "attemptCount",
      "created_at" AS "createdAt"
    FROM "email_outbox_messages"
    WHERE "status" IN ('PENDING', 'FAILED')
      AND "next_attempt_at" <= ${input.claimedAt}
      AND "attempt_count" < ${EMAIL_OUTBOX_MAX_ATTEMPTS}
    ORDER BY "next_attempt_at", "created_at", "id"
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  `;
  const row = rows[0];

  if (!row) {
    return { status: "EMPTY" };
  }

  if (row.kind === EmailOutboxKind.REPORT_CARD_ISSUED) await lockReportNoticeDelivery(transaction, row.id);

  const costAvailable = await reserveGlobalProviderCost(
    transaction,
    input.claimedAt,
    input.globalHourlyLimit,
  );

  if (!costAvailable) {
    return { status: "COST_LIMIT_REACHED" };
  }

  await transaction.emailOutboxMessage.update({
    where: { id: row.id },
    data: {
      status: EmailOutboxStatus.PROCESSING,
      attemptCount: { increment: 1 },
      processingStartedAt: input.claimedAt,
      lastErrorCode: null,
      updatedAt: input.claimedAt,
    },
  });

  return {
    status: "CLAIMED",
    message: {
      id: row.id,
      schoolId: row.schoolId,
      userId: row.userId,
      kind: row.kind,
      recipientEmail: row.recipientEmail,
      templateAlias: row.templateAlias,
      encryptedTemplateModel: Buffer.from(row.encryptedTemplateModel),
      encryptionNonce: Buffer.from(row.encryptionNonce),
      encryptionTag: Buffer.from(row.encryptionTag),
      encryptionKeyVersion: row.encryptionKeyVersion,
      attemptCount: row.attemptCount + 1,
      createdAt: row.createdAt,
    },
  };
}

export class OutboxLeaseLostError extends Error {
  constructor() {
    super("The email outbox processing lease is no longer active.");
    this.name = "OutboxLeaseLostError";
  }
}

export class PrismaEmailOutboxRepository implements EmailOutboxRepository {
  async enqueue(
    input: EnqueueEmailInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<void> {
    if (transaction) {
      await enqueueEmailBatch(transaction, [input]);
      return;
    }

    await managementDatabase.$transaction((activeTransaction) =>
      enqueueEmailBatch(activeTransaction, [input]),
    );
  }

  async claimNext(input: {
    claimedAt: Date;
    globalHourlyLimit: number;
  }): Promise<ClaimEmailResult> {
    return managementDatabase.$transaction((transaction) =>
      claimNextEmail(transaction, input),
    );
  }

  async markSent(input: {
    id: string;
    providerMessageId: string;
    sentAt: Date;
  }): Promise<void> {
    const result = await managementDatabase.emailOutboxMessage.updateMany({
      where: { id: input.id, status: EmailOutboxStatus.PROCESSING },
      data: {
        status: EmailOutboxStatus.SENT,
        processingStartedAt: null,
        providerMessageId: input.providerMessageId,
        sentAt: input.sentAt,
        lastErrorCode: null,
        updatedAt: input.sentAt,
      },
    });

    if (result.count !== 1 && !await managementDatabase.emailOutboxMessage.findFirst({
      where: { id: input.id, status: EmailOutboxStatus.SENT, providerMessageId: input.providerMessageId }, select: { id: true },
    })) {
      throw new OutboxLeaseLostError();
    }
  }

  async markFailed(
    input: FailClaimedEmailInput,
  ): Promise<TerminalEmailOutboxStatus> {
    return managementDatabase.$transaction(async (transaction) => {
      const rows = await transaction.$queryRaw<LockedOutboxAttempt[]>`
        SELECT "attempt_count" AS "attemptCount"
          FROM "email_outbox_messages"
         WHERE "id" = ${input.id}::uuid
           AND "status" = 'PROCESSING'
         FOR UPDATE
      `;
      const row = rows[0];

      if (!row) {
        throw new OutboxLeaseLostError();
      }

      const status =
        input.permanent || row.attemptCount >= EMAIL_OUTBOX_MAX_ATTEMPTS
          ? EmailOutboxStatus.DEAD_LETTER
          : EmailOutboxStatus.FAILED;

      await transaction.emailOutboxMessage.update({
        where: { id: input.id },
        data: {
          status,
          processingStartedAt: null,
          nextAttemptAt:
            status === EmailOutboxStatus.DEAD_LETTER
              ? input.failedAt
              : input.nextAttemptAt,
          lastErrorCode: input.errorCode,
          updatedAt: input.failedAt,
        },
      });

      return status;
    });
  }
}

export const emailOutboxRepository = new PrismaEmailOutboxRepository();
