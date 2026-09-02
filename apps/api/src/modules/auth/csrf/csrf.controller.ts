import type { RequestHandler } from "express";

import { successResponse } from "../../../shared/http/api-response.js";
import { protectAuthenticationResponse } from "../auth-response.js";
import { setCsrfCookie } from "./csrf-cookie.js";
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
): RequestHandler {
  return (request, response, next) => {
    try {
      const csrfToken = issueCsrfToken(response, resolveBinding(request));

      response.status(200).json(successResponse({ csrfToken }));
    } catch (error: unknown) {
      next(error);
    }
  };
}
