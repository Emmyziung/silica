import type { Request } from "express";

import { RateLimitedError, ServiceUnavailableError } from "../../../shared/errors/http-errors.js";
import { authenticatedContext } from "../sessions/session.middleware.js";
import type { ProtectedOperation } from "./rate-limit.policies.js";
import { rateLimitService, type RateLimitService } from "./rate-limit.service.js";

export type ProtectedRateCheck = (request: Request, operation: ProtectedOperation) => Promise<void>;

export function createProtectedRateCheck(service: Pick<RateLimitService, "checkProtected"> = rateLimitService): ProtectedRateCheck {
  return async (request, operation) => {
    const actor = authenticatedContext(request);
    const address = request.ip ?? request.socket.remoteAddress;
    const decision = await service.checkProtected({ operation, actor, address }).catch((cause: unknown) => {
      throw new ServiceUnavailableError({ cause });
    });
    if ("retryAfterSeconds" in decision) throw new RateLimitedError(decision.retryAfterSeconds);
  };
}

export const enforceProtectedRate = createProtectedRateCheck();
