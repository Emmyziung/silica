import { ERROR_CODES } from "../../../shared/errors/error-codes.js";
import {
  ConflictError,
  ForbiddenError,
  UnauthorizedError,
} from "../../../shared/errors/http-errors.js";

export class InvalidMfaFlowError extends UnauthorizedError {
  constructor() {
    super({
      code: ERROR_CODES.INVALID_MFA_PROOF,
      message: "The authentication proof is invalid or has expired.",
    });
  }
}

export class RecentAuthenticationRequiredError extends ForbiddenError {
  constructor() {
    super({
      code: ERROR_CODES.RECENT_AUTHENTICATION_REQUIRED,
      message: "Recent password and multi-factor authentication is required.",
    });
  }
}

export class FactorOperationDeniedError extends ConflictError {
  constructor() {
    super({
      code: ERROR_CODES.FACTOR_OPERATION_DENIED,
      message: "The authentication-factor operation cannot be completed.",
    });
  }
}
