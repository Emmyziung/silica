import type { Request, RequestHandler } from "express";

import { successResponse } from "../../../shared/http/api-response.js";
import { protectAuthenticationResponse } from "../auth-response.js";
import { sendMfaCompletion } from "../mfa/mfa-response.js";
import type { AuthenticatedRequestContext } from "../sessions/session.types.js";
import {
  passkeyService,
  type PasskeyService,
} from "./passkey.service.js";

type ContextResolver = (request: Request) => AuthenticatedRequestContext | null;
type SchoolResolver = (request: Request) => string | null;
type OriginResolver = (request: Request) => string;

export function createPasskeyRegistrationOptionsController(
  resolveSchool: SchoolResolver,
  resolveContext: ContextResolver,
  resolveOrigin: OriginResolver,
  service: Pick<PasskeyService, "registrationOptions"> = passkeyService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const result = await service.registrationOptions(
        request.body,
        resolveSchool(request),
        resolveContext(request),
        resolveOrigin(request),
      );
      protectAuthenticationResponse(response);
      response.status(200).json(successResponse(result));
    } catch (error: unknown) {
      next(error);
    }
  };
}

export function createPasskeyRegistrationVerificationController(
  resolveSchool: SchoolResolver,
  resolveContext: ContextResolver,
  resolveOrigin: OriginResolver,
  service: Pick<PasskeyService, "verifyRegistration"> = passkeyService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const result = await service.verifyRegistration(
        request.body,
        resolveSchool(request),
        resolveContext(request),
        resolveOrigin(request),
      );
      sendMfaCompletion(request, response, result, resolveOrigin);
    } catch (error: unknown) {
      next(error);
    }
  };
}

export function createPasskeyAuthenticationOptionsController(
  resolveSchool: SchoolResolver,
  resolveContext: ContextResolver,
  resolveOrigin: OriginResolver,
  service: Pick<PasskeyService, "authenticationOptions"> = passkeyService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const result = await service.authenticationOptions(
        request.body,
        resolveSchool(request),
        resolveContext(request),
        resolveOrigin(request),
      );
      protectAuthenticationResponse(response);
      response.status(200).json(successResponse(result));
    } catch (error: unknown) {
      next(error);
    }
  };
}

export function createPasskeyAuthenticationVerificationController(
  resolveSchool: SchoolResolver,
  resolveContext: ContextResolver,
  resolveOrigin: OriginResolver,
  service: Pick<PasskeyService, "verifyAuthentication"> = passkeyService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const result = await service.verifyAuthentication(
        request.body,
        resolveSchool(request),
        resolveContext(request),
        resolveOrigin(request),
      );
      sendMfaCompletion(request, response, result, resolveOrigin);
    } catch (error: unknown) {
      next(error);
    }
  };
}
