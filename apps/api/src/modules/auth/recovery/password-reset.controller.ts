import type { Request, RequestHandler } from "express";

import { successResponse } from "../../../shared/http/api-response.js";
import { protectAuthenticationResponse } from "../auth-response.js";
import { clearCsrfCookie } from "../csrf/csrf-cookie.js";
import { passwordHttpError } from "../password/password-http-error.js";
import { clearSessionCookie } from "../sessions/session-cookie.js";
import type { PasswordResetService } from "./password-reset.service.js";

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
      next(passwordHttpError(error));
    }
  };
}
