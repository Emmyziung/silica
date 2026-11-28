import { ERROR_CODES } from "../../../shared/errors/error-codes.js";
import { BadRequestError } from "../../../shared/errors/http-errors.js";

export class InvalidPasswordResetError extends BadRequestError {
  constructor() {
    super({
      code: ERROR_CODES.INVALID_PASSWORD_RESET,
      message: "The password reset request is invalid or has expired.",
    });
  }
}
