import { Router, type Request, type RequestHandler } from "express";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { createCsrfProtection } from "../csrf/csrf.middleware.js";
import { csrfBindingForOrigin } from "../login/login.controller.js";
import { createRecoveryRequestController } from "./recovery-request.controller.js";
import type { RecoveryScope } from "./recovery-request.repository.js";
import { recoveryRequestService, type RecoveryRequestService } from "./recovery-request.service.js";

export function createRecoveryRequestRouter(options: {
  resolveOrigin: (request: Request) => string;
  resolveScope: (request: Request) => RecoveryScope;
  service?: Pick<RecoveryRequestService, "request">;
  throttle?: RequestHandler;
}): Router {
  const router = Router();
  router.post(
    "/auth/recovery/request",
    createCsrfProtection(csrfBindingForOrigin(options.resolveOrigin)),
    requireJsonContentType,
    ...(options.throttle ? [options.throttle] : []),
    createRecoveryRequestController(options.resolveScope, options.service ?? recoveryRequestService),
  );
  return router;
}
