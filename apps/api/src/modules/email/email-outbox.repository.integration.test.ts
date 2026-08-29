import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import {
  EmailOutboxKind,
  EmailOutboxStatus,
} from "../../generated/prisma/enums.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";
import { emailOutboxCryptography } from "./email-outbox.crypto.js";
import { emailOutboxRepository } from "./email-outbox.repository.js";
import { postmarkWebhookRepository } from "./postmark-webhook.repository.js";

const outboxIds: string[] = [];
const costWindows: Date[] = [];

async function enqueueAt(createdAt: Date, label: string): Promise<string> {
  const id = randomUUID();
  const identity = {
    id,
    schoolId: null,
    userId: null,
    kind: EmailOutboxKind.SECURITY_ALERT,
    recipientEmail: `${label}@example.test`,
    templateAlias: "security-alert",
  } as const;
  const protectedModel = emailOutboxCryptography.protect(identity, {
    alert: label,
  });

  await emailOutboxRepository.enqueue({
    ...identity,
    ...protectedModel,
    createdAt,
  });
  outboxIds.push(id);

  return id;
}

afterAll(async () => {
  if (outboxIds.length > 0) {
    await managementDatabase.emailWebhookEvent.deleteMany({
      where: { outboxMessageId: { in: outboxIds } },
    });
  }

  if (outboxIds.length > 0) {
    await managementDatabase.emailOutboxMessage.deleteMany({
      where: { id: { in: outboxIds } },
    });
  }

  if (costWindows.length > 0) {
    await managementDatabase.rateLimitBucket.deleteMany({
      where: {
        policy: "email_global_cost_hourly",
        windowStartedAt: { in: costWindows },
      },
    });
  }

  await disconnectDatabase();
});

describe("email outbox persistence", () => {
  it("claims without message loss and opens the hourly cost circuit atomically", async () => {
    const createdAt = new Date("2000-01-01T00:00:00.000Z");
    const firstId = await enqueueAt(createdAt, `first-${randomUUID()}`);
    await enqueueAt(
      new Date("2000-01-01T00:00:01.000Z"),
      `second-${randomUUID()}`,
    );
    const claimedAt = new Date("2000-01-01T00:01:00.000Z");
    costWindows.push(new Date("2000-01-01T00:00:00.000Z"));

    const firstClaim = await emailOutboxRepository.claimNext({
      claimedAt,
      globalHourlyLimit: 1,
    });
    const circuitResult = await emailOutboxRepository.claimNext({
      claimedAt,
      globalHourlyLimit: 1,
    });

    expect(firstClaim).toMatchObject({
      status: "CLAIMED",
      message: { id: firstId, attemptCount: 1 },
    });
    expect(circuitResult).toEqual({ status: "COST_LIMIT_REACHED" });

    await expect(
      emailOutboxRepository.markFailed({
        id: firstId,
        errorCode: "POSTMARK_HTTP_503",
        failedAt: claimedAt,
        nextAttemptAt: new Date("2000-01-01T00:02:00.000Z"),
        permanent: false,
      }),
    ).resolves.toBe(EmailOutboxStatus.FAILED);

    const persisted =
      await managementDatabase.emailOutboxMessage.findUniqueOrThrow({
        where: { id: firstId },
      });
    expect(persisted).toMatchObject({
      status: EmailOutboxStatus.FAILED,
      attemptCount: 1,
      processingStartedAt: null,
      lastErrorCode: "POSTMARK_HTTP_503",
    });

    await managementDatabase.emailOutboxMessage.update({
      where: { id: firstId },
      data: {
        status: EmailOutboxStatus.PROCESSING,
        attemptCount: 10,
        processingStartedAt: claimedAt,
      },
    });
    await expect(
      emailOutboxRepository.markFailed({
        id: firstId,
        errorCode: "POSTMARK_HTTP_503",
        failedAt: claimedAt,
        nextAttemptAt: new Date("2000-01-01T00:03:00.000Z"),
        permanent: false,
      }),
    ).resolves.toBe(EmailOutboxStatus.DEAD_LETTER);
  });

  it("processes an exact webhook replay once and reconciles a processing lease", async () => {
    const createdAt = new Date("2001-01-01T00:00:00.000Z");
    const outboxId = await enqueueAt(createdAt, `webhook-${randomUUID()}`);
    const receivedAt = new Date("2001-01-01T00:02:00.000Z");
    const providerMessageId = `provider-${randomUUID()}`;
    const eventFingerprint = Buffer.alloc(32, 31);

    await managementDatabase.emailOutboxMessage.update({
      where: { id: outboxId },
      data: {
        status: EmailOutboxStatus.PROCESSING,
        attemptCount: 1,
        processingStartedAt: new Date("2001-01-01T00:01:00.000Z"),
      },
    });
    const webhook = {
      eventFingerprint,
      eventType: "Delivery",
      outboxId,
      providerMessageId,
      receivedAt,
    };

    await expect(postmarkWebhookRepository.record(webhook)).resolves.toEqual({
      duplicate: false,
      rejected: false,
    });
    await expect(postmarkWebhookRepository.record(webhook)).resolves.toEqual({
      duplicate: true,
      rejected: false,
    });

    const [outbox, eventCount] = await Promise.all([
      managementDatabase.emailOutboxMessage.findUniqueOrThrow({
        where: { id: outboxId },
      }),
      managementDatabase.emailWebhookEvent.count({
        where: { eventFingerprint },
      }),
    ]);
    expect(outbox).toMatchObject({
      status: EmailOutboxStatus.SENT,
      providerMessageId,
      processingStartedAt: null,
      sentAt: receivedAt,
    });
    expect(eventCount).toBe(1);
  });
});
