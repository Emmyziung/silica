import type { Request, RequestHandler } from "express";
import { Router } from "express";

import { createCsrfTokenController } from "../csrf/csrf.controller.js";
import {
  createCsrfProtection,
  type CsrfBindingResolver,
} from "../csrf/csrf.middleware.js";
import {
  createListSessionsController,
  createLogoutAllController,
  createLogoutController,
  createRevokeSessionController,
} from "./session.controller.js";
import { authenticatedContext } from "./session.middleware.js";
import { sessionService, type SessionService } from "./session.service.js";

function authenticatedCsrfBinding(
  resolveOrigin: (request: Request) => string,
): CsrfBindingResolver {
  return (request) => ({
    audience: resolveOrigin(request),
    sessionId: authenticatedContext(request).sessionId,
  });
}

export function createSessionRouter(
  resolveOrigin: (request: Request) => string,
  authenticate: RequestHandler,
  service: Pick<
    SessionService,
    "listOwned" | "revokeAllOwned" | "revokeOwned"
  > = sessionService,
): Router {
  const router = Router();
  const csrfBinding = authenticatedCsrfBinding(resolveOrigin);
  const csrf = createCsrfProtection(csrfBinding);

  router.get(
    "/auth/session/csrf-token",
    authenticate,
    createCsrfTokenController(csrfBinding),
  );
  router.get(
    "/auth/sessions",
    authenticate,
    createListSessionsController(service),
  );
  router.delete(
    "/auth/sessions/:sessionId",
    authenticate,
    csrf,
    createRevokeSessionController(service),
  );
  router.post(
    "/auth/logout",
    authenticate,
    csrf,
    createLogoutController(service),
  );
  router.post(
    "/auth/logout-all",
    authenticate,
    csrf,
    createLogoutAllController(service),
  );

  return router;
}
