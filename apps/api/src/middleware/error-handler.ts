import type { ErrorRequestHandler, Request } from "express";
import { z } from "zod";

import { AppError } from "../shared/errors/app-error.js";
import { ERROR_CODES } from "../shared/errors/error-codes.js";
import {
  BadRequestError,
  PayloadTooLargeError,
  RateLimitedError,
} from "../shared/errors/http-errors.js";
import { errorResponse } from "../shared/http/api-response.js";

function isBodyParserError(
  error: unknown,
  expectedType: string,
  expectedStatus: number,
): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  const candidate = error as Error & {
    status?: unknown;
    type?: unknown;
  };

  return candidate.type === expectedType && candidate.status === expectedStatus;
}

function normalizeOperationalError(error: unknown): AppError | undefined {
  if (error instanceof AppError) {
    return error;
  }

  if (error instanceof z.ZodError) {
    return new BadRequestError({
      code: ERROR_CODES.VALIDATION_ERROR,
      message: "The request contains invalid data.",
      cause: error,
    });
  }

  if (isBodyParserError(error, "entity.parse.failed", 400)) {
    return new BadRequestError({
      code: ERROR_CODES.BAD_REQUEST,
      message: "The request body contains invalid JSON.",
      cause: error,
    });
  }

  if (isBodyParserError(error, "entity.too.large", 413)) {
    return new PayloadTooLargeError({ cause: error });
  }

  return undefined;
}

function requestIdFrom(request: Request): string {
  return typeof request.id === "string" ? request.id : "unavailable";
}

function errorForLogging(error: unknown): Error {
  if (error instanceof Error) {
    return error;
  }

  return new Error("A non-Error value was thrown.");
}

export const errorHandler: ErrorRequestHandler = (
  error,
  request,
  response,
  next,
) => {
  if (response.headersSent) {
    response.err = errorForLogging(error);
    next(new Error("An error occurred after the response started."));
    return;
  }

  const operationalError = normalizeOperationalError(error);
  const requestId = requestIdFrom(request);

  if (operationalError !== undefined) {
    if (operationalError instanceof RateLimitedError) {
      response.setHeader("Retry-After", operationalError.retryAfterSeconds);
    }
    response.status(operationalError.statusCode).json(
      errorResponse({
        code: operationalError.code,
        message: operationalError.message,
        requestId,
      }),
    );
    return;
  }

  response.err = errorForLogging(error);
  response.status(500).json(
    errorResponse({
      code: ERROR_CODES.INTERNAL_SERVER_ERROR,
      message: "An unexpected error occurred.",
      requestId,
    }),
  );
};
