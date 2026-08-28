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
