import { randomInt } from "node:crypto";

import { reportCardDeliveryBlock } from "../academic/report-cards/report-card-notification.service.js";
import { env } from "../../config/env.js";
import { logger } from "../../infrastructure/logging/logger.js";
import { EmailProviderError } from "./email-provider.errors.js";
import type { EmailProvider } from "./email.types.js";
import {
  emailOutboxCryptography,
  InvalidEmailTemplateModelError,
  type EmailOutboxCryptography,
} from "./email-outbox.crypto.js";
import {
  emailOutboxRepository,
  OutboxLeaseLostError,
  type EmailOutboxRepository,
} from "./email-outbox.repository.js";

const MAXIMUM_BACKOFF_MILLISECONDS = 24 * 60 * 60 * 1_000;

export type EmailWorkerOutcome =
  | "COST_LIMIT_REACHED"
  | "DEAD_LETTERED"
  | "EMPTY"
  | "LEASE_LOST"
  | "RETRY_SCHEDULED"
  | "SENT";

interface EmailOutboxWorkerDependencies {
  cryptography: EmailOutboxCryptography;
  globalHourlyLimit: number;
  now: () => Date;
  provider: EmailProvider;
  randomJitter: (maximumExclusive: number) => number;
  repository: EmailOutboxRepository;
}

function retryAt(
  failedAt: Date,
  attemptCount: number,
  jitter: (maximumExclusive: number) => number,
): Date {
  const exponentialDelay = Math.min(
    60_000 * 2 ** Math.max(0, attemptCount - 1),
    MAXIMUM_BACKOFF_MILLISECONDS,
  );
  const maximumJitter = Math.min(Math.floor(exponentialDelay / 4), 60_000);
  const jitterMilliseconds = maximumJitter > 0 ? jitter(maximumJitter) : 0;

  return new Date(failedAt.getTime() + exponentialDelay + jitterMilliseconds);
}

export class EmailOutboxWorker {
  constructor(private readonly dependencies: EmailOutboxWorkerDependencies) {}

  async processOne(): Promise<EmailWorkerOutcome> {
    const claimedAt = this.dependencies.now();
    const claim = await this.dependencies.repository.claimNext({
      claimedAt,
      globalHourlyLimit: this.dependencies.globalHourlyLimit,
    });

    if (claim.status !== "CLAIMED") {
      return claim.status;
    }

    const { message } = claim;
    let templateModel;

    try {
      templateModel = this.dependencies.cryptography.reveal(message, message);
    } catch (error: unknown) {
      if (!(error instanceof InvalidEmailTemplateModelError)) {
        throw error;
      }

      await this.dependencies.repository.markFailed({
        id: message.id,
        errorCode: "OUTBOX_DECRYPTION_FAILED",
        failedAt: this.dependencies.now(),
        nextAttemptAt: this.dependencies.now(),
        permanent: true,
      });
      logger.error(
        { outboxId: message.id, errorCode: "OUTBOX_DECRYPTION_FAILED" },
        "Encrypted email outbox payload was rejected",
      );
      return "DEAD_LETTERED";
    }

    try {
      if (message.kind === "REPORT_CARD_ISSUED") {
        const blocked = await reportCardDeliveryBlock(message);
        if (blocked) throw new EmailProviderError(blocked, false);
      }
      const receipt = await this.dependencies.provider.sendTemplate({
        outboxId: message.id,
        kind: message.kind,
        recipientEmail: message.recipientEmail,
        templateAlias: message.templateAlias,
        templateModel,
      });

      await this.dependencies.repository.markSent({
        id: message.id,
        providerMessageId: receipt.providerMessageId,
        sentAt: this.dependencies.now(),
      });

      return "SENT";
    } catch (error: unknown) {
      if (error instanceof OutboxLeaseLostError) return "LEASE_LOST";
      const providerError =
        error instanceof EmailProviderError
          ? error
          : new EmailProviderError("EMAIL_PROVIDER_UNEXPECTED_ERROR", true);
      const failedAt = this.dependencies.now();
      const status = await this.dependencies.repository.markFailed({
        id: message.id,
        errorCode: providerError.code,
        failedAt,
        nextAttemptAt: retryAt(
          failedAt,
          message.attemptCount,
          this.dependencies.randomJitter,
        ),
        permanent: !providerError.retryable,
      }).catch((cause: unknown) => {
        if (cause instanceof OutboxLeaseLostError) return null;
        throw cause;
      });
      if (!status) return "LEASE_LOST";

      logger.warn(
        {
          outboxId: message.id,
          errorCode: providerError.code,
          retryable: providerError.retryable,
        },
        "Email provider delivery attempt failed",
      );

      return status === "DEAD_LETTER" ? "DEAD_LETTERED" : "RETRY_SCHEDULED";
    }
  }
}

export function createEmailOutboxWorker(
  provider: EmailProvider,
): EmailOutboxWorker {
  return new EmailOutboxWorker({
    cryptography: emailOutboxCryptography,
    globalHourlyLimit: env.EMAIL_GLOBAL_SEND_LIMIT_PER_HOUR,
    now: () => new Date(),
    provider,
    randomJitter: randomInt,
    repository: emailOutboxRepository,
  });
}
