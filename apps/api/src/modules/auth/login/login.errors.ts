import { ERROR_CODES } from "../../../shared/errors/error-codes.js";
import { UnauthorizedError } from "../../../shared/errors/http-errors.js";

export class InvalidLoginError extends UnauthorizedError {
  constructor() {
    super({
      code: ERROR_CODES.INVALID_CREDENTIALS,
      message: "The credentials are invalid.",
    });
  }
}

export class LoginCompletionDeniedError extends Error {
  constructor() {
    super("The login cannot be completed.");
    this.name = "LoginCompletionDeniedError";
  }
}
