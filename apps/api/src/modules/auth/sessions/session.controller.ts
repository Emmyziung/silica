import type { RequestHandler } from "express";

import { successResponse } from "../../../shared/http/api-response.js";
import { protectAuthenticationResponse } from "../auth-response.js";
import { clearCsrfCookie } from "../csrf/csrf-cookie.js";
import { clearSessionCookie } from "./session-cookie.js";
import { authenticatedContext } from "./session.middleware.js";
import { sessionService, type SessionService } from "./session.service.js";

function clearAuthenticationCookies(
  response: Parameters<typeof clearSessionCookie>[0],
): void {
  clearSessionCookie(response);
  clearCsrfCookie(response);
}

export function createListSessionsController(
  service: Pick<SessionService, "listOwned"> = sessionService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const sessions = await service.listOwned(authenticatedContext(request));

      protectAuthenticationResponse(response);
      response.status(200).json(
        successResponse(
          sessions.map((session) => ({
            id: session.id,
            createdAt: session.createdAt.toISOString(),
            lastActivityAt: session.lastActivityAt.toISOString(),
            idleExpiresAt: session.idleExpiresAt.toISOString(),
            absoluteExpiresAt: session.absoluteExpiresAt.toISOString(),
            current: session.current,
          })),
        ),
      );
    } catch (error: unknown) {
      next(error);
    }
  };
}

export function createRevokeSessionController(
  service: Pick<SessionService, "revokeOwned"> = sessionService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const result = await service.revokeOwned(
        authenticatedContext(request),
        request.params.sessionId,
      );

      if (result.revokedCurrentSession) {
        clearAuthenticationCookies(response);
      }

      protectAuthenticationResponse(response);
      response.status(200).json(successResponse({ revoked: true }));
    } catch (error: unknown) {
      next(error);
    }
  };
}

export function createLogoutController(
  service: Pick<SessionService, "revokeOwned"> = sessionService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const context = authenticatedContext(request);

      await service.revokeOwned(context, context.sessionId);
      clearAuthenticationCookies(response);
      protectAuthenticationResponse(response);
      response.status(200).json(successResponse({ loggedOut: true }));
    } catch (error: unknown) {
      next(error);
    }
  };
}

export function createLogoutAllController(
  service: Pick<SessionService, "revokeAllOwned"> = sessionService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const result = await service.revokeAllOwned(
        authenticatedContext(request),
      );

      clearAuthenticationCookies(response);
      protectAuthenticationResponse(response);
      response.status(200).json(successResponse(result));
    } catch (error: unknown) {
      next(error);
    }
  };
}
