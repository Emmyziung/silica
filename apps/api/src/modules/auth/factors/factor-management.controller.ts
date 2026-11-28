import type { Request, RequestHandler } from "express";

import { successResponse } from "../../../shared/http/api-response.js";
import { protectAuthenticationResponse } from "../auth-response.js";
import { sendRotatedSession } from "../mfa/mfa-response.js";
import { authenticatedContext } from "../sessions/session.middleware.js";
import {
  factorManagementService,
  type FactorManagementService,
} from "./factor-management.service.js";

export function createListFactorsController(
  service: Pick<FactorManagementService, "list"> = factorManagementService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const factors = await service.list(authenticatedContext(request));
      protectAuthenticationResponse(response);
      response.status(200).json(successResponse(factors));
    } catch (error: unknown) {
      next(error);
    }
  };
}

export function createBeginFactorEnrollmentController(
  service: Pick<FactorManagementService, "beginEnrollment"> =
    factorManagementService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const flow = await service.beginEnrollment(authenticatedContext(request));
      protectAuthenticationResponse(response);
      response.status(200).json(
        successResponse({
          flow: { id: flow.id, token: flow.token, expiresAt: flow.expiresAt },
        }),
      );
    } catch (error: unknown) {
      next(error);
    }
  };
}

export function createRemovePasskeyController(
  resolveOrigin: (request: Request) => string,
  service: Pick<FactorManagementService, "removePasskey"> =
    factorManagementService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const session = await service.removePasskey(
        authenticatedContext(request),
        request.params.passkeyId,
      );
      sendRotatedSession(request, response, session, resolveOrigin);
    } catch (error: unknown) {
      next(error);
    }
  };
}

export function createRemoveTotpController(
  resolveOrigin: (request: Request) => string,
  service: Pick<FactorManagementService, "removeTotp"> = factorManagementService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const session = await service.removeTotp(authenticatedContext(request));
      sendRotatedSession(request, response, session, resolveOrigin);
    } catch (error: unknown) {
      next(error);
    }
  };
}

export function createRegenerateRecoveryCodesController(
  resolveOrigin: (request: Request) => string,
  service: Pick<FactorManagementService, "regenerateRecoveryCodes"> =
    factorManagementService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const result = await service.regenerateRecoveryCodes(
        authenticatedContext(request),
      );
      sendRotatedSession(
        request,
        response,
        result.session,
        resolveOrigin,
        result.codes,
      );
    } catch (error: unknown) {
      next(error);
    }
  };
}
