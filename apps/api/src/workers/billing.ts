import { setTimeout as delay } from "node:timers/promises";

import { connectDatabase, disconnectDatabase } from "../infrastructure/database/lifecycle.js";
import { logger } from "../infrastructure/logging/logger.js";
import { billingConfiguration } from "../modules/billing/billing-config.js";
import { processBillingWork } from "../modules/billing/billing-webhooks.js";

async function runBillingWorker() {
  const config = billingConfiguration();
  if (!config) throw new Error("Paystack configuration is required for the billing worker.");
  await connectDatabase();
  let stopping = false;
  const stop = () => { stopping = true; };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  logger.info({ billingMode: config.provider.mode }, "Billing worker started");
  try {
    while (!stopping) {
      try {
        if (!await processBillingWork(config)) await delay(2_000);
      } catch (error) {
        logger.error({ err: error }, "Billing worker iteration failed");
        await delay(5_000);
      }
    }
  } finally {
    await disconnectDatabase();
  }
}

void runBillingWorker().catch((error: unknown) => {
  logger.fatal({ err: error }, "Billing worker failed to start");
  process.exitCode = 1;
});
