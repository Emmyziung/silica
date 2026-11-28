import { Router, type RequestHandler } from "express";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { createCsrfTokenController } from "../csrf/csrf.controller.js";
import { createCsrfProtection } from "../csrf/csrf.middleware.js";
import type { SessionSchoolResolver } from "../sessions/session.middleware.js";
import {
  createLoginController,
  csrfBindingForOrigin,
} from "./login.controller.js";
import { loginService, type LoginService } from "./login.service.js";

export function createLoginRouter(options: {
  resolveOrigin: Parameters<typeof csrfBindingForOrigin>[0];
  resolveSchoolId: SessionSchoolResolver;
  service?: Pick<LoginService, "login">;
  throttle?: RequestHandler;
}): Router {
  const router = Router();
  const csrfBinding = csrfBindingForOrigin(options.resolveOrigin);

  router.get("/auth/csrf-token", createCsrfTokenController(csrfBinding));
  router.post(
    "/auth/login",
    createCsrfProtection(csrfBinding),
    requireJsonContentType,
    ...(options.throttle ? [options.throttle] : []),
    createLoginController(
      options.resolveSchoolId,
      csrfBinding,
      options.service ?? loginService,
    ),
  );

  return router;
}
