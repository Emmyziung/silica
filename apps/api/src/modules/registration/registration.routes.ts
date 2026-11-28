import type { Request, RequestHandler } from "express";
import { Router } from "express";

import { requireJsonContentType } from "../../middleware/require-json.js";
import { createCsrfProtection } from "../auth/csrf/csrf.middleware.js";
import { csrfBindingForOrigin } from "../auth/login/login.controller.js";
import {
  createSchoolEmailVerificationController,
  createSchoolRegistrationController,
} from "./registration.controller.js";
import {
  schoolRegistrationService,
  type SchoolRegistrationService,
} from "./registration.service.js";

export function createRegistrationRouter(
  resolveOrigin: (request: Request) => string,
  service: Pick<SchoolRegistrationService, "register" | "verifyEmail"> =
    schoolRegistrationService,
  throttle?: RequestHandler,
): Router {
  const router = Router();
  const csrfBinding = csrfBindingForOrigin(resolveOrigin);
  const csrf = createCsrfProtection(csrfBinding);

  router.post(
    "/schools/register",
    csrf,
    requireJsonContentType,
    ...(throttle ? [throttle] : []),
    createSchoolRegistrationController(service),
  );
  router.post(
    "/schools/verify-email",
    csrf,
    requireJsonContentType,
    createSchoolEmailVerificationController(service),
  );

  return router;
}
