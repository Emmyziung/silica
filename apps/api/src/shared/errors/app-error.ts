import type { ErrorCode } from "./error-codes.js";

interface AppErrorOptions {
  code: ErrorCode;
  message: string;
  statusCode: number;
  cause?: unknown;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;

  constructor({ code, message, statusCode, cause }: AppErrorOptions) {
    super(message, { cause });

    this.name = new.target.name;
    this.code = code;
    this.statusCode = statusCode;

    Error.captureStackTrace?.(this, new.target);
  }
}
