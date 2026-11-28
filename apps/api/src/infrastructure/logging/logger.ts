import pino, { type DestinationStream, type LoggerOptions } from "pino";

import { env } from "../../config/env.js";
import { serializeOperationalError } from "./operational-error.js";

const options: LoggerOptions = {
  level: env.LOG_LEVEL,
  base: {
    environment: env.NODE_ENV,
    service: "school-saas-api",
  },
  serializers: { err: serializeOperationalError },
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "req.headers['x-csrf-token']",
      "request.headers.authorization",
      "request.headers.cookie",
      "request.headers['x-csrf-token']",
      "password",
      "currentPassword",
      "newPassword",
      "token",
      "flowToken",
      "challengeSecret",
      "csrfToken",
    ],
    remove: true,
  },
};

export function createLogger(destination?: DestinationStream) {
  return pino(options, destination);
}

export const logger = createLogger();
