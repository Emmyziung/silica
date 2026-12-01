import type { RequestHandler } from "express";

import { env } from "../../../config/env.js";
import { readCookie } from "../../../shared/http/cookies.js";
import { successResponse } from "../../../shared/http/api-response.js";
import { protectAuthenticationResponse } from "../auth-response.js";
import { setCsrfCookie } from "./csrf-cookie.js";
import { csrfCookieName } from "./csrf.constants.js";
import {
  csrfTokenService,
  type CsrfTokenBinding,
  type CsrfTokenService,
} from "./csrf-token.js";

type CsrfBindingResolver = Parameters<
  typeof import("./csrf.middleware.js").createCsrfProtection
>[0];

export function issueCsrfToken(
  response: Parameters<typeof setCsrfCookie>[0],
  binding: CsrfTokenBinding,
  tokenService: Pick<CsrfTokenService, "issue"> = csrfTokenService,
): string {
  const token = tokenService.issue(binding);

  setCsrfCookie(response, token);
  protectAuthenticationResponse(response);

  return token;
}

export function createCsrfTokenController(
  resolveBinding: CsrfBindingResolver,
  reuseExisting = false,
): RequestHandler {
  return (request, response, next) => {
    try {
      const binding = resolveBinding(request);
      const existing = reuseExisting ? readCookie(request, csrfCookieName(env.NODE_ENV)) : null;
      const csrfToken = existing && csrfTokenService.verify(existing, existing, binding) ? existing : issueCsrfToken(response, binding);

      protectAuthenticationResponse(response);
      response.status(200).json(successResponse({ csrfToken }));
    } catch (error: unknown) {
      next(error);
    }
  };
}
