import { Router, type Request, type RequestHandler } from "express";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { successResponse } from "../../../shared/http/api-response.js";
import { protectAuthenticationResponse } from "../auth-response.js";
import { clearCsrfCookie } from "../csrf/csrf-cookie.js";
import { authenticatedCsrfBinding } from "../csrf/csrf-origin.js";
import { createCsrfProtection } from "../csrf/csrf.middleware.js";
import { sendRotatedSession } from "../mfa/mfa-response.js";
import { passwordHttpError } from "../password/password-http-error.js";
import { clearSessionCookie } from "../sessions/session-cookie.js";
import { authenticatedContext } from "../sessions/session.middleware.js";
import { emailChangeService, type EmailChangeService } from "./email-change.service.js";
import { passwordChangeService, type PasswordChangeService } from "./password-change.service.js";

export function createCredentialRouter(
  resolveOrigin: (request: Request) => string,
  authenticate: RequestHandler,
  service: Pick<PasswordChangeService, "change"> = passwordChangeService,
  emailService: Pick<EmailChangeService, "start" | "confirm"> = emailChangeService,
): Router {
  const router = Router();
  const csrf = createCsrfProtection(authenticatedCsrfBinding(resolveOrigin));

  const boundary: RequestHandler[] = [
    (_request, response, next) => {
      protectAuthenticationResponse(response);
      next();
    },
    authenticate,
    csrf,
    requireJsonContentType,
  ];
  router.post("/auth/password/change", ...boundary,
    async (request, response, next) => {
      try {
        const session = await service.change(request.body, authenticatedContext(request));
        sendRotatedSession(request, response, session, resolveOrigin);
      } catch (error: unknown) {
        next(passwordHttpError(error));
      }
    },
  );
  router.post("/auth/email/change/request", ...boundary, async (request, response) => {
    await emailService.start(request.body, authenticatedContext(request), resolveOrigin(request));
    response.status(202).json(successResponse({ status: "EMAIL_CONFIRMATION_REQUIRED" }));
  });
  router.post("/auth/email/change/confirm", ...boundary, async (request, response) => {
    await emailService.confirm(request.body, authenticatedContext(request), resolveOrigin(request));
    clearSessionCookie(response);
    clearCsrfCookie(response);
    response.status(200).json(successResponse({ status: "SIGN_IN_REQUIRED" }));
  });

  return router;
}
