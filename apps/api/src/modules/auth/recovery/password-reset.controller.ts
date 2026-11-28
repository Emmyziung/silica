import type { Request, RequestHandler } from "express";

import { ERROR_CODES } from "../../../shared/errors/error-codes.js";
import { BadRequestError, ServiceUnavailableError } from "../../../shared/errors/http-errors.js";
import { successResponse } from "../../../shared/http/api-response.js";
import { protectAuthenticationResponse } from "../auth-response.js";
import { clearCsrfCookie } from "../csrf/csrf-cookie.js";
import { PasswordScreeningUnavailableError } from "../password/compromised-password.service.js";
import { CompromisedPasswordError } from "../password/password.service.js";
import { clearSessionCookie } from "../sessions/session-cookie.js";
import type { PasswordResetService } from "./password-reset.service.js";

export function resetHttpError(error: unknown): unknown {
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

export function createPasswordResetController(
  resolveSchoolId: (request: Request) => string,
  service: Pick<PasswordResetService, "complete">,
): RequestHandler {
  return async (request, response, next) => {
    protectAuthenticationResponse(response);
    try {
      await service.complete(request.body, resolveSchoolId(request));
      clearSessionCookie(response);
      clearCsrfCookie(response);
      response.status(200).json(successResponse({ status: "PASSWORD_RESET" }));
    } catch (error: unknown) {
      next(resetHttpError(error));
    }
  };
}
