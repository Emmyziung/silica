import { ERROR_CODES } from "../../../shared/errors/error-codes.js";
import {
  NotFoundError,
  UnauthorizedError,
} from "../../../shared/errors/http-errors.js";

export class SessionIssuanceDeniedError extends Error {
  constructor() {
    super("A session cannot be issued for this account.");
    this.name = "SessionIssuanceDeniedError";
  }
}

export class InvalidSessionError extends UnauthorizedError {
  constructor() {
    super({
      code: ERROR_CODES.UNAUTHORIZED,
      message: "Authentication is required.",
    });
  }
}

export class SessionNotFoundError extends NotFoundError {
  constructor() {
    super({
      code: ERROR_CODES.SESSION_NOT_FOUND,
      message: "The session was not found.",
    });
  }
}
