import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { pinoHttp } from "pino-http";

import { env } from "../config/env.js";
import { logger } from "../infrastructure/logging/logger.js";
import { serializeOperationalError } from "../infrastructure/logging/operational-error.js";

const REQUEST_ID_HEADER = "x-request-id";
const REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function resolveRequestId(request: Request): string {
  if (env.NODE_ENV === "production") return randomUUID();

  const header = request.headers[REQUEST_ID_HEADER];
  const candidate = Array.isArray(header) ? header[0] : header;

  if (candidate !== undefined && REQUEST_ID_PATTERN.test(candidate)) {
    return candidate;
  }

  return randomUUID();
}

function requestContext(request: Request) {
  const routePath: unknown = request.route?.path;
  return {
    path: typeof routePath === "string" ? routePath : undefined,
    tenantId: request.tenant?.id,
    actorUserId: request.auth?.userId,
    actorRole: request.auth?.role,
  };
}

export const requestLogger = pinoHttp<Request, Response>({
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
  customSuccessObject(request, _response, record) {
    return { ...record, ...requestContext(request) };
  },
  customErrorObject(request, _response, _error, record) {
    return { ...record, ...requestContext(request) };
  },
  customSuccessMessage() {
    return "HTTP request completed";
  },
  customErrorMessage() {
    return "HTTP request failed";
  },
  wrapSerializers: false,
  serializers: {
    request(request: Request) {
      return {
        method: request.method,
      };
    },
    response(response: Response) {
      return {
        statusCode: response.statusCode,
      };
    },
    error: serializeOperationalError,
  },
});
