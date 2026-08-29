import { describe, expect, it, vi } from "vitest";

import { EmailOutboxKind, EmailOutboxStatus } from "../../generated/prisma/enums.js";
import { VersionedAeadKeyRing } from "../../shared/crypto/versioned-aead.js";
import { EmailProviderError } from "./email-provider.errors.js";
import { EmailOutboxCryptography } from "./email-outbox.crypto.js";
import type {
  ClaimEmailResult,
  EmailOutboxRepository,
} from "./email-outbox.repository.js";
import { EmailOutboxWorker } from "./email-outbox.worker.js";

const NOW = new Date("2026-08-29T18:00:00.000Z");
const identity = {
  id: "8daed30d-7017-4274-9279-f68e719ea63b",
  schoolId: "48b4e8a9-e9b0-4194-a01a-10bb7b93f60a",
  userId: "be52983c-46d9-4a39-81d2-f771cdb570cb",
  kind: EmailOutboxKind.ACCOUNT_ACTIVATION,
  recipientEmail: "teacher@example.test",
  templateAlias: "account-activation",
} as const;

function fixture() {
  const key = Buffer.alloc(32, 26).toString("base64url");
  const cryptography = new EmailOutboxCryptography(
    new VersionedAeadKeyRing(`v1=${key}`),
  );
  const protectedModel = cryptography.protect(identity, {
    activationUrl: "https://school.example.test/activate#secret",
  });
  const claim: ClaimEmailResult = {
    status: "CLAIMED",
    message: {
      ...identity,
      ...protectedModel,
      attemptCount: 2,
      createdAt: NOW,
    },
  };
  const markFailed = vi.fn(
    async (input: { permanent: boolean }) =>
      input.permanent
        ? EmailOutboxStatus.DEAD_LETTER
        : EmailOutboxStatus.FAILED,
  );
  const markSent = vi.fn().mockResolvedValue(undefined);
  const repository: EmailOutboxRepository = {
    enqueue: vi.fn(),
    claimNext: vi.fn().mockResolvedValue(claim),
    markFailed,
    markSent,
  };

  return { cryptography, markFailed, markSent, repository };
}

describe("email outbox worker", () => {
  it("decrypts only after claiming and marks a provider receipt sent", async () => {
    const { cryptography, markSent, repository } = fixture();
    const sendTemplate = vi
      .fn()
      .mockResolvedValue({ providerMessageId: "postmark-message-id" });
    const worker = new EmailOutboxWorker({
      cryptography,
      globalHourlyLimit: 100,
      now: () => NOW,
      provider: { sendTemplate },
      randomJitter: () => 0,
      repository,
    });

    await expect(worker.processOne()).resolves.toBe("SENT");
    expect(sendTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        templateModel: {
          activationUrl: "https://school.example.test/activate#secret",
        },
      }),
    );
    expect(markSent).toHaveBeenCalledWith({
      id: identity.id,
      providerMessageId: "postmark-message-id",
      sentAt: NOW,
    });
  });

  it("schedules exponential retry for a transient provider failure", async () => {
    const { cryptography, markFailed, repository } = fixture();
    const worker = new EmailOutboxWorker({
      cryptography,
      globalHourlyLimit: 100,
      now: () => NOW,
      provider: {
        sendTemplate: vi
          .fn()
          .mockRejectedValue(
            new EmailProviderError("POSTMARK_HTTP_503", true),
          ),
      },
      randomJitter: () => 0,
      repository,
    });

    await expect(worker.processOne()).resolves.toBe("RETRY_SCHEDULED");
    expect(markFailed).toHaveBeenCalledWith({
      id: identity.id,
      errorCode: "POSTMARK_HTTP_503",
      failedAt: NOW,
      nextAttemptAt: new Date("2026-08-29T18:02:00.000Z"),
      permanent: false,
    });
  });

  it("dead-letters a permanent provider rejection without retrying", async () => {
    const { cryptography, markFailed, repository } = fixture();
    const worker = new EmailOutboxWorker({
      cryptography,
      globalHourlyLimit: 100,
      now: () => NOW,
      provider: {
        sendTemplate: vi
          .fn()
          .mockRejectedValue(
            new EmailProviderError("POSTMARK_HTTP_422", false),
          ),
      },
      randomJitter: () => 0,
      repository,
    });

    await expect(worker.processOne()).resolves.toBe("DEAD_LETTERED");
    expect(markFailed).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "POSTMARK_HTTP_422",
        permanent: true,
      }),
    );
  });

  it("does not contact the provider when the global cost circuit is open", async () => {
    const { cryptography, repository } = fixture();
    repository.claimNext = vi
      .fn()
      .mockResolvedValue({ status: "COST_LIMIT_REACHED" });
    const sendTemplate = vi.fn();
    const worker = new EmailOutboxWorker({
      cryptography,
      globalHourlyLimit: 100,
      now: () => NOW,
      provider: { sendTemplate },
      randomJitter: () => 0,
      repository,
    });

    await expect(worker.processOne()).resolves.toBe("COST_LIMIT_REACHED");
    expect(sendTemplate).not.toHaveBeenCalled();
  });
});
