import { setTimeout as delay } from "node:timers/promises";
import { connectDatabase, disconnectDatabase } from "../infrastructure/database/lifecycle.js";
import { logger } from "../infrastructure/logging/logger.js";
import { processAcademicImportWork } from "../modules/academic/imports/academic-import.worker.js";

async function run() {
  await connectDatabase();
  const stop = new AbortController();
  process.once("SIGTERM", () => stop.abort());
  process.once("SIGINT", () => stop.abort());
  logger.info("Academic import worker started");
  try {
    while (!stop.signal.aborted) {
      try {
        if (!await processAcademicImportWork()) await delay(1_000);
      } catch (error) {
        logger.error({ errorType: error instanceof Error ? error.name : "Unknown" }, "Academic import worker could not process a job");
        await delay(2_000);
      }
    }
  } finally {
    await disconnectDatabase();
  }
}

void run().catch((error: unknown) => {
  logger.fatal({ errorType: error instanceof Error ? error.name : "Unknown" }, "Academic import worker failed to start");
  process.exitCode = 1;
});
