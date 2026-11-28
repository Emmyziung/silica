import type { RequestHandler } from "express";

import { ERROR_CODES } from "../../shared/errors/error-codes.js";
import {
  BadRequestError,
  ConflictError,
  ServiceUnavailableError,
} from "../../shared/errors/http-errors.js";
import { successResponse } from "../../shared/http/api-response.js";
import { protectAuthenticationResponse } from "../auth/auth-response.js";
import { verifiedCsrfProof } from "../auth/csrf/csrf.middleware.js";
import { CompromisedPasswordError } from "../auth/password/password.service.js";
import { PasswordScreeningUnavailableError } from "../auth/password/compromised-password.service.js";
import {
  InvalidSchoolEmailVerificationError,
  RegistrationUnavailableError,
} from "./registration.errors.js";
import {
  schoolRegistrationService,
  type SchoolRegistrationService,
} from "./registration.service.js";

function registrationHttpError(error: unknown): unknown {
  if (error instanceof RegistrationUnavailableError) {
    return new ConflictError({
      code: ERROR_CODES.REGISTRATION_UNAVAILABLE,
      message: "The school registration could not be completed.",
      cause: error,
    });
  }

  if (error instanceof InvalidSchoolEmailVerificationError) {
    return new BadRequestError({
      code: ERROR_CODES.INVALID_EMAIL_VERIFICATION,
      message: "The email verification request is invalid or has expired.",
      cause: error,
    });
  }

  if (error instanceof CompromisedPasswordError) {
    return new BadRequestError({
      code: ERROR_CODES.PASSWORD_REJECTED,
      message: "Choose a password that has not appeared in known breaches.",
      cause: error,
    });
  }

  if (error instanceof PasswordScreeningUnavailableError) {
    return new ServiceUnavailableError({ cause: error });
  }

  return error;
}

export function createSchoolRegistrationController(
  service: Pick<SchoolRegistrationService, "register"> =
    schoolRegistrationService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const result = await service.register(
        request.body,
        verifiedCsrfProof(request),
      );

      protectAuthenticationResponse(response);
      response.status(202).json(successResponse(result));
    } catch (error: unknown) {
      next(registrationHttpError(error));
    }
  };
}

export function createSchoolEmailVerificationController(
  service: Pick<SchoolRegistrationService, "verifyEmail"> =
    schoolRegistrationService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const result = await service.verifyEmail(request.body);

      protectAuthenticationResponse(response);
      response.status(200).json(successResponse(result));
    } catch (error: unknown) {
      next(registrationHttpError(error));
    }
  };
}

export function createSchoolVerificationResendController(
  service: Pick<SchoolRegistrationService, "resendVerification"> = schoolRegistrationService,
): RequestHandler {
  return async (request, response) => {
    protectAuthenticationResponse(response);
    const result = await service.resendVerification(request.body, verifiedCsrfProof(request));
    response.status(202).json(successResponse(result));
  };
}
