import type { Request, RequestHandler } from "express";

import { sendMfaCompletion } from "../mfa/mfa-response.js";
import type { AuthenticatedRequestContext } from "../sessions/session.types.js";
import {
  recoveryCodeService,
  type RecoveryCodeService,
} from "./recovery-code.service.js";

export function createRecoveryCodeVerificationController(
  resolveSchool: (request: Request) => string | null,
  resolveContext: (request: Request) => AuthenticatedRequestContext | null,
  resolveOrigin: (request: Request) => string,
  service: Pick<RecoveryCodeService, "verify"> = recoveryCodeService,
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
