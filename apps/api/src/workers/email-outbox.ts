import { setTimeout as delay } from "node:timers/promises";

import {
  connectDatabase,
  disconnectDatabase,
} from "../infrastructure/database/lifecycle.js";
import { logger } from "../infrastructure/logging/logger.js";
import { createEmailOutboxWorker } from "../modules/email/email-outbox.worker.js";
import { createPostmarkEmailProvider } from "../modules/email/postmark-email.provider.js";

const EMPTY_QUEUE_DELAY_MILLISECONDS = 2_000;
const CIRCUIT_BREAKER_DELAY_MILLISECONDS = 60_000;
const UNEXPECTED_ERROR_DELAY_MILLISECONDS = 5_000;

async function runEmailOutboxWorker(): Promise<void> {
  const provider = createPostmarkEmailProvider();

  if (!provider) {
    throw new Error(
      "Postmark email configuration is required to run the email worker.",
    );
  }

  await connectDatabase();
  const worker = createEmailOutboxWorker(provider);
  let stopping = false;

  const requestStop = (signal: NodeJS.Signals): void => {
    if (!stopping) {
      stopping = true;
      logger.info({ signal }, "Email outbox worker shutdown requested");
    }
  };

  process.once("SIGINT", () => requestStop("SIGINT"));
  process.once("SIGTERM", () => requestStop("SIGTERM"));
  logger.info("Email outbox worker started");

  try {
    while (!stopping) {
      try {
        const outcome = await worker.processOne();

        if (outcome === "EMPTY") {
          await delay(EMPTY_QUEUE_DELAY_MILLISECONDS);
        } else if (outcome === "COST_LIMIT_REACHED") {
          logger.warn("Email provider global hourly cost limit reached");
          await delay(CIRCUIT_BREAKER_DELAY_MILLISECONDS);
        }
      } catch (error: unknown) {
        logger.error({ err: error }, "Email outbox worker iteration failed");
        await delay(UNEXPECTED_ERROR_DELAY_MILLISECONDS);
      }
    }
  } finally {
    await disconnectDatabase();
    logger.info("Email outbox worker stopped");
  }
}

void runEmailOutboxWorker().catch((error: unknown) => {
  logger.fatal({ err: error }, "Email outbox worker failed to start");
  process.exitCode = 1;
});
