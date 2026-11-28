import { createApp } from "./app.js";
import { env } from "./config/env.js";
import {
  connectDatabase,
  disconnectDatabase,
} from "./infrastructure/database/lifecycle.js";
import { logger } from "./infrastructure/logging/logger.js";

async function startServer(): Promise<void> {
  await connectDatabase();

  const app = createApp();
  const server = app.listen(env.PORT, env.HOST);
  let isShuttingDown = false;

  server.on("listening", () => {
    logger.info(
      {
        host: env.HOST,
        port: env.PORT,
      },
      "API listening",
    );
  });

  server.on("error", (error) => {
    logger.fatal({ err: error }, "API server error");
    void disconnectDatabase().catch((disconnectError: unknown) => {
      logger.fatal({ err: disconnectError }, "API database disconnect failed");
    });
    process.exitCode = 1;
  });

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (isShuttingDown) {
      return;
    }

    isShuttingDown = true;
    logger.info({ signal }, "API shutdown started");

    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve();
      });
    });

    await disconnectDatabase();
    logger.info("API shutdown completed");
  };

  process.once("SIGINT", () => {
    void shutdown("SIGINT").catch((error: unknown) => {
      logger.fatal({ err: error }, "API shutdown failed");
      process.exitCode = 1;
    });
  });

  process.once("SIGTERM", () => {
    void shutdown("SIGTERM").catch((error: unknown) => {
      logger.fatal({ err: error }, "API shutdown failed");
      process.exitCode = 1;
    });
  });
}

void startServer().catch((error: unknown) => {
  logger.fatal({ err: error }, "API failed to start");
  process.exitCode = 1;
});
