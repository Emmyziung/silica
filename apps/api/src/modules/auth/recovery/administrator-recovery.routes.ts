import { Router, type Request, type RequestHandler } from "express";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { successResponse } from "../../../shared/http/api-response.js";
import { protectAuthenticationResponse } from "../auth-response.js";
import { clearCsrfCookie } from "../csrf/csrf-cookie.js";
import { createCsrfProtection } from "../csrf/csrf.middleware.js";
import { csrfBindingForOrigin } from "../login/login.controller.js";
import { passwordHttpError } from "../password/password-http-error.js";
import { clearSessionCookie } from "../sessions/session-cookie.js";
import { administratorRecoveryService, type AdministratorRecoveryService } from "./administrator-recovery.service.js";

export function createAdministratorRecoveryRouter(options: {
  resolveOrigin: (request: Request) => string;
  resolveSchoolId: (request: Request) => string | null;
  service?: Pick<AdministratorRecoveryService, "passkeyOptions" | "complete">;
  throttle?: RequestHandler;
}): Router {
  const router = Router();
  const service = options.service ?? administratorRecoveryService;
  const csrf = createCsrfProtection(csrfBindingForOrigin(options.resolveOrigin));
  const boundary = [csrf, requireJsonContentType, ...(options.throttle ? [options.throttle] : [])];

  router.post("/auth/recovery/administrator/passkey/options", ...boundary,
    async (request, response) => {
      protectAuthenticationResponse(response);
      const result = await service.passkeyOptions(request.body, options.resolveSchoolId(request), options.resolveOrigin(request));
      response.json(successResponse(result));
    },
  );
  router.post("/auth/recovery/administrator/reset-password", ...boundary,
    async (request, response, next) => {
      protectAuthenticationResponse(response);
      try {
        await service.complete(request.body, options.resolveSchoolId(request), options.resolveOrigin(request));
        clearSessionCookie(response);
        clearCsrfCookie(response);
        response.json(successResponse({ status: "PASSWORD_RESET" }));
      } catch (error: unknown) {
        next(passwordHttpError(error));
      }
    },
  );
  return router;
}
