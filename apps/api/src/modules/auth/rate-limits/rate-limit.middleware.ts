import { setTimeout } from "node:timers/promises";

import type { RequestHandler } from "express";

import { AppError } from "../../../shared/errors/app-error.js";
import { ERROR_CODES } from "../../../shared/errors/error-codes.js";
import { userEmailSchema } from "../../users/user-identity.schema.js";
import { protectAuthenticationResponse } from "../auth-response.js";
import { loginIdentifierSchema } from "../login/login.schema.js";
import type { SessionSchoolResolver } from "../sessions/session.middleware.js";
import { rateLimitService, type RateLimitedOperation, type RateLimitService } from "./rate-limit.service.js";

export function createAuthRateLimits(service: Pick<RateLimitService, "check"> = rateLimitService) {
  function limit(operation: RateLimitedOperation, resolveSchoolId?: SessionSchoolResolver): RequestHandler {
    return async (request, response, next) => {
      protectAuthenticationResponse(response);
      const identifier = operation === "LOGIN"
        ? loginIdentifierSchema.safeParse(request.body?.identifier)
        : userEmailSchema.safeParse(request.body?.email);
      const decision = await service.check({
        operation,
        address: request.ip ?? request.socket.remoteAddress,
        ...(resolveSchoolId && identifier.success
          ? { account: { schoolId: resolveSchoolId(request), identifier: identifier.data } }
          : {}),
      });
      if ("retryAfterSeconds" in decision) {
        response.setHeader("Retry-After", decision.retryAfterSeconds);
        throw new AppError({
          code: ERROR_CODES.RATE_LIMITED,
          message: "Too many requests. Try again later.",
          statusCode: 429,
        });
      }
      if (decision.delayMs > 0) await setTimeout(decision.delayMs);
      next();
    };
  }

  return {
    login: (resolveSchoolId: SessionSchoolResolver) => limit("LOGIN", resolveSchoolId),
    recoveryRequest: (resolveSchoolId: SessionSchoolResolver) => limit("RECOVERY_REQUEST", resolveSchoolId),
    recoveryProof: limit("RECOVERY_PROOF"),
    registration: limit("REGISTRATION"),
  };
}
