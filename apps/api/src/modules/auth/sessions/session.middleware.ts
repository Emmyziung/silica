import type { Request, RequestHandler, Response } from "express";

import type { UserRole } from "../../../generated/prisma/enums.js";
import { ForbiddenError } from "../../../shared/errors/http-errors.js";
import { readCookie } from "../../../shared/http/cookies.js";
import { env } from "../../../config/env.js";
import { tenantNotFoundError } from "../../schools/school.errors.js";
import { clearCsrfCookie } from "../csrf/csrf-cookie.js";
import { auditBoundaryDenial, type BoundaryAuditor } from "../security-audit/boundary-audit.js";
import { clearSessionCookie } from "./session-cookie.js";
import { sessionCookieName } from "./session.constants.js";
import { InvalidSessionError } from "./session.errors.js";
import {
  sessionService,
  type SessionService,
} from "./session.service.js";
import type { AuthenticatedRequestContext } from "./session.types.js";

export type SessionSchoolResolver = (request: Request) => string | null;

export function platformSessionSchool(): null {
  return null;
}

export function tenantSessionSchool(request: Request): string {
  if (!request.tenant) {
    throw tenantNotFoundError();
  }

  return request.tenant.id;
}

function clearAuthenticationCookies(response: Response): void {
  clearSessionCookie(response);
  clearCsrfCookie(response);
}

export function createSessionAuthentication(
  resolveSchoolId: SessionSchoolResolver,
  service: Pick<SessionService, "resolve"> = sessionService,
  audit?: BoundaryAuditor,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const schoolId = resolveSchoolId(request);
      const token = readCookie(
        request,
        sessionCookieName(env.NODE_ENV),
      );
      const context = await service.resolve(token, schoolId);

      if (!context || context.schoolId !== schoolId) {
        if (context || (schoolId !== null && token && /^[A-Za-z0-9_-]{43}$/u.test(token))) {
          await auditBoundaryDenial(audit, request, "tenant_session_rejected", schoolId);
        }
        clearAuthenticationCookies(response);
        next(new InvalidSessionError());
        return;
      }

      Object.defineProperty(request, "auth", {
        configurable: false,
        enumerable: false,
        value: context,
        writable: false,
      });
      request.log = request.log.child({
        actorUserId: context.userId,
        actorRole: context.role,
      });
      next();
    } catch (error: unknown) {
      next(error);
    }
  };
}

export function authenticatedContext(
  request: Request,
): AuthenticatedRequestContext {
  if (!request.auth) {
    throw new InvalidSessionError();
  }

  return request.auth;
}

export function requireRoles(...allowedRoles: readonly UserRole[]): RequestHandler {
  const allowed = new Set(allowedRoles);

  return (request, _response, next) => {
    try {
      const context = authenticatedContext(request);

      if (!allowed.has(context.role)) {
        next(new ForbiddenError());
        return;
      }

      next();
    } catch (error: unknown) {
      next(error);
    }
  };
}
