import { Router, type Request, type RequestHandler } from "express";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { createCsrfProtection } from "../csrf/csrf.middleware.js";
import { csrfBindingForOrigin } from "../login/login.controller.js";
import { createPasswordResetController } from "./password-reset.controller.js";
import { passwordResetService, type PasswordResetService } from "./password-reset.service.js";

export function createPasswordResetRouter(options: {
  resolveOrigin: (request: Request) => string;
  resolveSchoolId: (request: Request) => string;
  service?: Pick<PasswordResetService, "complete">;
  throttle?: RequestHandler;
}): Router {
  const router = Router();
  router.post(
    "/auth/recovery/reset-password",
    createCsrfProtection(csrfBindingForOrigin(options.resolveOrigin)),
    requireJsonContentType,
    ...(options.throttle ? [options.throttle] : []),
    createPasswordResetController(options.resolveSchoolId, options.service ?? passwordResetService),
  );
  return router;
}
