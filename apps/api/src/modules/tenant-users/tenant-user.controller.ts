import type { RequestHandler } from "express";

import { ERROR_CODES } from "../../shared/errors/error-codes.js";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  ServiceUnavailableError,
} from "../../shared/errors/http-errors.js";
import { successResponse } from "../../shared/http/api-response.js";
import {
  authenticatedContext,
  tenantSessionSchool,
} from "../auth/sessions/session.middleware.js";
import { protectAuthenticationResponse } from "../auth/auth-response.js";
import { verifiedCsrfProof } from "../auth/csrf/csrf.middleware.js";
import { PasswordScreeningUnavailableError } from "../auth/password/compromised-password.service.js";
import { CompromisedPasswordError } from "../auth/password/password.service.js";
import {
  InvalidAccountActivationError,
  TenantUserInvitationDeniedError,
  TenantUserInvitationUnavailableError,
} from "./tenant-user.errors.js";
import { tenantUserService, type TenantUserService } from "./tenant-user.service.js";

function tenantUserHttpError(error: unknown): unknown {
  if (error instanceof InvalidAccountActivationError) {
    return new BadRequestError({
      code: ERROR_CODES.INVALID_ACCOUNT_ACTIVATION,
      message: "The account activation request is invalid or has expired.",
      cause: error,
    });
  }

  if (error instanceof TenantUserInvitationDeniedError) {
    return new ForbiddenError({ cause: error });
  }

  if (error instanceof TenantUserInvitationUnavailableError) {
    return new ConflictError({
      message: "The tenant user invitation could not be completed.",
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

export function createAccountActivationController(
  service: Pick<TenantUserService, "activate"> = tenantUserService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const result = await service.activate(
        request.body,
        verifiedCsrfProof(request),
        tenantSessionSchool(request),
      );

      protectAuthenticationResponse(response);
      response.status(200).json(successResponse(result));
    } catch (error: unknown) {
      next(tenantUserHttpError(error));
    }
  };
}

export function createTenantUserInvitationController(
  service: Pick<TenantUserService, "invite"> = tenantUserService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const context = authenticatedContext(request);
      const result = await service.invite(request.body, {
        actorUserId: context.userId,
        schoolId: context.schoolId,
        sessionId: context.sessionId,
      });

      protectAuthenticationResponse(response);
      response.status(202).json(successResponse(result));
    } catch (error: unknown) {
      next(tenantUserHttpError(error));
    }
  };
}

export function createTenantUserActivationResendController(
  service: Pick<TenantUserService, "resendActivation"> = tenantUserService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const { userId, schoolId, sessionId } = authenticatedContext(request);
      const result = await service.resendActivation(request.params.userId, { actorUserId: userId, schoolId, sessionId });
      response.status(202).json(successResponse(result));
    } catch (error: unknown) {
      next(tenantUserHttpError(error));
    }
  };
}
