import type { Request, RequestHandler } from "express";
import { Router } from "express";
import { z } from "zod";

import { UserRole } from "../../generated/prisma/enums.js";
import { requireJsonContentType } from "../../middleware/require-json.js";
import { listResponse, successResponse } from "../../shared/http/api-response.js";
import { protectAuthenticationResponse } from "../auth/auth-response.js";
import { authenticatedCsrfBinding } from "../auth/csrf/csrf-origin.js";
import { createCsrfProtection } from "../auth/csrf/csrf.middleware.js";
import { csrfBindingForOrigin } from "../auth/login/login.controller.js";
import type { ProtectedRateCheck } from "../auth/rate-limits/protected-rate-limit.js";
import {
  authenticatedContext,
  requireRoles,
  tenantSessionSchool,
} from "../auth/sessions/session.middleware.js";
import {
  createAccountActivationController,
  createTenantUserActivationResendController,
  createTenantUserInvitationController,
} from "./tenant-user.controller.js";
import { listTenantStaffUsers, userDirectoryQuery } from "./tenant-user-directory.js";
import { tenantUserService, type TenantUserService } from "./tenant-user.service.js";
import { tenantUserAccessService, type TenantUserAccessService } from "./tenant-user-access.service.js";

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
  access: Pick<TenantUserAccessService, "suspend" | "changeRole"> = tenantUserAccessService,
  resend: Pick<TenantUserService, "resendActivation"> = tenantUserService,
  checkRate?: ProtectedRateCheck,
): Router {
  const router = Router();
  const csrf = createCsrfProtection(authenticatedCsrfBinding(resolveOrigin));
  const administrators = requireRoles(UserRole.SCHOOL_ADMIN);

  router.get("/users", authenticate, administrators, async (request, response) => {
    protectAuthenticationResponse(response);
    const schoolId = tenantSessionSchool(request);
    const query = userDirectoryQuery.parse(request.query);
    const { records, total } = await listTenantStaffUsers(schoolId, query);
    response.json(listResponse(records, { page: query.page, pageSize: query.pageSize, total }));
  });

  router.post(
    "/users",
    authenticate,
    csrf,
    requireJsonContentType,
    administrators,
    createTenantUserInvitationController(service, checkRate),
  );

  const sensitiveChange: RequestHandler[] = [
    (_request, response, next) => {
      protectAuthenticationResponse(response);
      next();
    },
    authenticate, csrf, requireJsonContentType, administrators,
  ];
  router.post("/users/:userId/resend-activation", ...sensitiveChange, (request, _response, next) => {
    z.strictObject({}).parse(request.body);
    next();
  }, createTenantUserActivationResendController(resend, checkRate));
  router.post("/users/:userId/suspend", ...sensitiveChange, async (request, response) => {
    z.strictObject({}).parse(request.body);
    const result = await access.suspend(request.params.userId, authenticatedContext(request));
    response.json(successResponse(result));
  });
  router.patch("/users/:userId/role", ...sensitiveChange, async (request, response) => {
    const result = await access.changeRole(request.params.userId, request.body, authenticatedContext(request));
    response.json(successResponse(result));
  });

  return router;
}
