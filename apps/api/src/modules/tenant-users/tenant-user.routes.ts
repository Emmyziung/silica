import type { Request, RequestHandler } from "express";
import { Router } from "express";

import { UserRole } from "../../generated/prisma/enums.js";
import { requireJsonContentType } from "../../middleware/require-json.js";
import { createCsrfProtection } from "../auth/csrf/csrf.middleware.js";
import { csrfBindingForOrigin } from "../auth/login/login.controller.js";
import {
  authenticatedContext,
  requireRoles,
} from "../auth/sessions/session.middleware.js";
import {
  createAccountActivationController,
  createTenantUserInvitationController,
} from "./tenant-user.controller.js";
import { tenantUserService, type TenantUserService } from "./tenant-user.service.js";

export function createAccountActivationRouter(
  resolveOrigin: (request: Request) => string,
  service: Pick<TenantUserService, "activate"> = tenantUserService,
): Router {
  const router = Router();
  const csrfBinding = csrfBindingForOrigin(resolveOrigin);

  router.post(
    "/auth/activate-account",
    createCsrfProtection(csrfBinding),
    requireJsonContentType,
    createAccountActivationController(service),
  );

  return router;
}

export function createTenantUserRouter(
  resolveOrigin: (request: Request) => string,
  authenticate: RequestHandler,
  service: Pick<TenantUserService, "invite"> = tenantUserService,
): Router {
  const router = Router();
  const csrfBinding = (request: Request) => ({
    audience: resolveOrigin(request),
    sessionId: authenticatedContext(request).sessionId,
  });

  router.post(
    "/users",
    authenticate,
    createCsrfProtection(csrfBinding),
    requireJsonContentType,
    requireRoles(UserRole.SCHOOL_ADMIN),
    createTenantUserInvitationController(service),
  );

  return router;
}
