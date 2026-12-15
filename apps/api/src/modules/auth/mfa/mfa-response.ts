import type { Request, Response } from "express";

import { successResponse } from "../../../shared/http/api-response.js";
import { protectAuthenticationResponse } from "../auth-response.js";
import { issueCsrfToken } from "../csrf/csrf.controller.js";
import { setSessionCookie } from "../sessions/session-cookie.js";
import type { IssuedSession } from "../sessions/session.types.js";
import type { MfaCompletionResult } from "./mfa-completion.js";

function authenticatedPayload(
  request: Request,
  response: Response,
  session: IssuedSession,
  resolveOrigin: (request: Request) => string,
  recoveryCodes: readonly string[] | null,
) {
  setSessionCookie(response, session.token);
  const csrfToken = issueCsrfToken(response, {
    audience: resolveOrigin(request),
    sessionId: session.context.sessionId,
  });

  return {
    status: "AUTHENTICATED" as const,
    csrfToken,
    session: {
      id: session.context.sessionId,
      userId: session.context.userId,
      schoolId: session.context.schoolId,
      role: session.context.role,
      idleExpiresAt: session.idleExpiresAt,
      absoluteExpiresAt: session.absoluteExpiresAt,
    },
    ...(recoveryCodes ? { recoveryCodes } : {}),
  };
}

export function sendMfaCompletion(
  request: Request,
  response: Response,
  result: MfaCompletionResult,
  resolveOrigin: (request: Request) => string,
): void {
  protectAuthenticationResponse(response);

  if (result.status === "ADDITIONAL_PASSKEY_REQUIRED") {
    response.status(200).json(
      successResponse({
        status: result.status,
        remainingPasskeys: result.remainingPasskeys,
      }),
    );
    return;
  }

  if (result.status === "LOGIN_REQUIRED") {
    response.status(200).json(successResponse({
      status: result.status,
      ...(result.recoveryCodes ? { recoveryCodes: result.recoveryCodes } : {}),
    }));
    return;
  }

  response.status(200).json(
    successResponse({ ...authenticatedPayload(request, response, result.session, resolveOrigin, result.recoveryCodes),
      ...(result.initialSchoolSetup ? { initialSchoolSetup: true } : {}),
    }),
  );
}

export function sendRotatedSession(
  request: Request,
  response: Response,
  session: IssuedSession,
  resolveOrigin: (request: Request) => string,
  recoveryCodes: readonly string[] | null = null,
): void {
  protectAuthenticationResponse(response);
  response.status(200).json(
    successResponse(
      authenticatedPayload(
        request,
        response,
        session,
        resolveOrigin,
        recoveryCodes,
      ),
    ),
  );
}
