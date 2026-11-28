import pino from "pino";

import { env } from "../../config/env.js";

export const logger = pino({
  level: env.LOG_LEVEL,
  base: {
    environment: env.NODE_ENV,
    service: "school-saas-api",
  },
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
});
