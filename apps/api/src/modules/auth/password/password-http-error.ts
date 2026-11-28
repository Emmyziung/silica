import { ERROR_CODES } from "../../../shared/errors/error-codes.js";
import { BadRequestError, ServiceUnavailableError } from "../../../shared/errors/http-errors.js";
import { PasswordScreeningUnavailableError } from "./compromised-password.service.js";
import { CompromisedPasswordError } from "./password.service.js";

export function passwordHttpError(error: unknown): unknown {
  if (error instanceof CompromisedPasswordError) {
    return new BadRequestError({
      code: ERROR_CODES.PASSWORD_REJECTED,
      message: "Choose a password that has not appeared in known breaches.",
      cause: error,
    });
  }
  if (error instanceof PasswordScreeningUnavailableError) {
    return new ServiceUnavailableError({ cause: error });
  }
  return error;
}
