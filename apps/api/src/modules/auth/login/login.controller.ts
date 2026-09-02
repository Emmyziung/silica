import type { Request, RequestHandler } from "express";

import { successResponse } from "../../../shared/http/api-response.js";
import { issueCsrfToken } from "../csrf/csrf.controller.js";
import type { CsrfBindingResolver } from "../csrf/csrf.middleware.js";
import { protectAuthenticationResponse } from "../auth-response.js";
import { setSessionCookie } from "../sessions/session-cookie.js";
import type { SessionSchoolResolver } from "../sessions/session.middleware.js";
import { loginService, type LoginService } from "./login.service.js";

export function createLoginController(
  resolveSchoolId: SessionSchoolResolver,
  resolveCsrfBinding: CsrfBindingResolver,
  service: Pick<LoginService, "login"> = loginService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const result = await service.login(
        request.body,
        resolveSchoolId(request),
      );

      protectAuthenticationResponse(response);

      if (result.status === "PRE_AUTHENTICATION_REQUIRED") {
        response.status(200).json(
          successResponse({
            status: result.status,
            next: result.next,
            availableFactors: result.availableFactors,
            flow: {
              id: result.flow.id,
              token: result.flow.token,
              expiresAt: result.flow.expiresAt,
            },
          }),
        );
        return;
      }

      setSessionCookie(response, result.session.token);
      const csrfToken = issueCsrfToken(response, {
        ...resolveCsrfBinding(request),
        sessionId: result.session.context.sessionId,
      });

      response.status(200).json(
        successResponse({
          status: result.status,
          csrfToken,
          session: {
            id: result.session.context.sessionId,
            userId: result.session.context.userId,
            schoolId: result.session.context.schoolId,
            role: result.session.context.role,
            idleExpiresAt: result.session.idleExpiresAt,
            absoluteExpiresAt: result.session.absoluteExpiresAt,
          },
        }),
      );
    } catch (error: unknown) {
      next(error);
    }
  };
}

export function csrfBindingForOrigin(
  resolveOrigin: (request: Request) => string,
  sessionId: string | null = null,
): CsrfBindingResolver {
  return (request) => ({
    audience: resolveOrigin(request),
    sessionId,
  });
}
