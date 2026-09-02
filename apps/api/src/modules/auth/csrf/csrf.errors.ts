import { ERROR_CODES } from "../../../shared/errors/error-codes.js";
import { ForbiddenError } from "../../../shared/errors/http-errors.js";

export class CsrfValidationError extends ForbiddenError {
  constructor() {
    super({
      code: ERROR_CODES.CSRF_VALIDATION_FAILED,
      message: "The request could not be verified.",
    });
  }
}
