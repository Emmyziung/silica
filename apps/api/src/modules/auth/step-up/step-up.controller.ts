import type { RequestHandler } from "express";

import { successResponse } from "../../../shared/http/api-response.js";
import { protectAuthenticationResponse } from "../auth-response.js";
import { authenticatedContext } from "../sessions/session.middleware.js";
import { stepUpService, type StepUpService } from "./step-up.service.js";

export function createStepUpController(
  service: Pick<StepUpService, "start"> = stepUpService,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const result = await service.start(request.body, authenticatedContext(request));
      protectAuthenticationResponse(response);
      response.status(200).json(
        successResponse({
          status: "MFA_REQUIRED",
          availableFactors: result.availableFactors,
          flow: {
            id: result.flow.id,
            token: result.flow.token,
            expiresAt: result.flow.expiresAt,
          },
        }),
      );
    } catch (error: unknown) {
      next(error);
    }
  };
}
