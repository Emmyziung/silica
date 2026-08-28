import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import pino from "pino";
import { pinoHttp } from "pino-http";

import { logger } from "../infrastructure/logging/logger.js";

const REQUEST_ID_HEADER = "x-request-id";
const REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function resolveRequestId(request: IncomingMessage): string {
  const header = request.headers[REQUEST_ID_HEADER];
  const candidate = Array.isArray(header) ? header[0] : header;

  if (candidate !== undefined && REQUEST_ID_PATTERN.test(candidate)) {
    return candidate;
  }

  return randomUUID();
}

function requestPath(request: IncomingMessage): string {
  return request.url?.split("?", 1)[0] ?? "/";
}

export const requestLogger = pinoHttp({
  logger,
  genReqId(request, response) {
    const requestId = resolveRequestId(request);
    response.setHeader(REQUEST_ID_HEADER, requestId);
    return requestId;
  },
  customAttributeKeys: {
    req: "request",
    res: "response",
    err: "error",
    responseTime: "durationMs",
  },
  customProps(request) {
    return {
      requestId: request.id,
    };
  },
  customLogLevel(_request, response, error) {
    if (error !== undefined || response.statusCode >= 500) {
      return "error";
    }

    if (response.statusCode >= 400) {
      return "warn";
    }

    return "info";
  },
  customSuccessMessage(request) {
    return `${request.method ?? "UNKNOWN"} ${requestPath(request)} completed`;
  },
  customErrorMessage(request) {
    return `${request.method ?? "UNKNOWN"} ${requestPath(request)} failed`;
  },
  wrapSerializers: false,
  serializers: {
    request(request: IncomingMessage) {
      return {
        method: request.method,
        path: requestPath(request),
      };
    },
    response(response: ServerResponse) {
      return {
        statusCode: response.statusCode,
      };
    },
    error: pino.stdSerializers.err,
  },
});
