import { AppError } from "./app-error.js";
import { ERROR_CODES, type ErrorCode } from "./error-codes.js";

interface HttpErrorOptions {
  cause?: unknown;
  code?: ErrorCode;
  message?: string;
}

export class BadRequestError extends AppError {
  constructor(options: HttpErrorOptions = {}) {
    super({
      code: options.code ?? ERROR_CODES.BAD_REQUEST,
      message: options.message ?? "The request could not be processed.",
      statusCode: 400,
      cause: options.cause,
    });
  }
}

export class UnauthorizedError extends AppError {
  constructor(options: HttpErrorOptions = {}) {
    super({
      code: options.code ?? ERROR_CODES.UNAUTHORIZED,
      message: options.message ?? "Authentication is required.",
      statusCode: 401,
      cause: options.cause,
    });
  }
}

export class ForbiddenError extends AppError {
  constructor(options: HttpErrorOptions = {}) {
    super({
      code: options.code ?? ERROR_CODES.FORBIDDEN,
      message:
        options.message ?? "You do not have permission to perform this action.",
      statusCode: 403,
      cause: options.cause,
    });
  }
}

export class NotFoundError extends AppError {
  constructor(options: HttpErrorOptions = {}) {
    super({
      code: options.code ?? ERROR_CODES.NOT_FOUND,
      message: options.message ?? "The requested resource was not found.",
      statusCode: 404,
      cause: options.cause,
    });
  }
}

export class ScopedResourceUnavailableError extends NotFoundError {}

export class ConflictError extends AppError {
  constructor(options: HttpErrorOptions = {}) {
    super({
      code: options.code ?? ERROR_CODES.CONFLICT,
      message: options.message ?? "The request conflicts with the current state.",
      statusCode: 409,
      cause: options.cause,
    });
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(options: HttpErrorOptions = {}) {
    super({
      code: options.code ?? ERROR_CODES.PAYLOAD_TOO_LARGE,
      message: options.message ?? "The request payload is too large.",
      statusCode: 413,
      cause: options.cause,
    });
  }
}

export class RateLimitedError extends AppError {
  constructor(readonly retryAfterSeconds: number) {
    super({
      code: ERROR_CODES.RATE_LIMITED,
      message: "Too many requests. Try again later.",
      statusCode: 429,
    });
  }
}

export class UnsupportedMediaTypeError extends AppError {
  constructor(options: HttpErrorOptions = {}) {
    super({
      code: options.code ?? ERROR_CODES.UNSUPPORTED_MEDIA_TYPE,
      message:
        options.message ?? "The request content type is not supported.",
      statusCode: 415,
      cause: options.cause,
    });
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(options: HttpErrorOptions = {}) {
    super({
      code: options.code ?? ERROR_CODES.SERVICE_UNAVAILABLE,
      message: options.message ?? "The service is temporarily unavailable.",
      statusCode: 503,
      cause: options.cause,
    });
  }
}
