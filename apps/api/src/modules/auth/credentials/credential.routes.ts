import { Router, type Request, type RequestHandler } from "express";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { protectAuthenticationResponse } from "../auth-response.js";
import { authenticatedCsrfBinding } from "../csrf/csrf-origin.js";
import { createCsrfProtection } from "../csrf/csrf.middleware.js";
import { sendRotatedSession } from "../mfa/mfa-response.js";
import { passwordHttpError } from "../password/password-http-error.js";
import { authenticatedContext } from "../sessions/session.middleware.js";
import { passwordChangeService, type PasswordChangeService } from "./password-change.service.js";

export function createCredentialRouter(
  resolveOrigin: (request: Request) => string,
  authenticate: RequestHandler,
  service: Pick<PasswordChangeService, "change"> = passwordChangeService,
): Router {
  const router = Router();
  const csrf = createCsrfProtection(authenticatedCsrfBinding(resolveOrigin));

  router.post("/auth/password/change",
    (_request, response, next) => {
      protectAuthenticationResponse(response);
      next();
    },
    authenticate,
    csrf,
    requireJsonContentType,
    async (request, response, next) => {
      try {
        const session = await service.change(request.body, authenticatedContext(request));
        sendRotatedSession(request, response, session, resolveOrigin);
      } catch (error: unknown) {
        next(passwordHttpError(error));
      }
    },
  );

  return router;
}
