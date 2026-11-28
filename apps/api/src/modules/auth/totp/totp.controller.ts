import type { Request, RequestHandler } from "express";

import { successResponse } from "../../../shared/http/api-response.js";
import { protectAuthenticationResponse } from "../auth-response.js";
import { sendMfaCompletion } from "../mfa/mfa-response.js";
import type { AuthenticatedRequestContext } from "../sessions/session.types.js";
import { totpService, type TotpService } from "./totp.service.js";

type ContextResolver = (request: Request) => AuthenticatedRequestContext | null;
type SchoolResolver = (request: Request) => string | null;
type OriginResolver = (request: Request) => string;

export function createTotpEnrollmentController(
  resolveSchool: SchoolResolver,
  resolveContext: ContextResolver,
  service: Pick<TotpService, "beginEnrollment"> = totpService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const result = await service.beginEnrollment(
        request.body,
        resolveSchool(request),
        resolveContext(request),
      );
      protectAuthenticationResponse(response);
      response.status(200).json(successResponse(result));
    } catch (error: unknown) {
      next(error);
    }
  };
}

export function createTotpEnrollmentConfirmationController(
  resolveSchool: SchoolResolver,
  resolveContext: ContextResolver,
  resolveOrigin: OriginResolver,
  service: Pick<TotpService, "confirmEnrollment"> = totpService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const result = await service.confirmEnrollment(
        request.body,
        resolveSchool(request),
        resolveContext(request),
      );
      sendMfaCompletion(request, response, result, resolveOrigin);
    } catch (error: unknown) {
      next(error);
    }
  };
}

export function createTotpVerificationController(
  resolveSchool: SchoolResolver,
  resolveContext: ContextResolver,
  resolveOrigin: OriginResolver,
  service: Pick<TotpService, "verify"> = totpService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const result = await service.verify(
        request.body,
        resolveSchool(request),
        resolveContext(request),
      );
      sendMfaCompletion(request, response, result, resolveOrigin);
    } catch (error: unknown) {
      next(error);
    }
  };
}
