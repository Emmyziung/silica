import type { Request, RequestHandler } from "express";

import { env } from "../../../config/env.js";
import { readCookie } from "../../../shared/http/cookies.js";
import { csrfCookieName, CSRF_HEADER_NAME } from "./csrf.constants.js";
import { CsrfValidationError } from "./csrf.errors.js";
import {
  csrfTokenService,
  type CsrfTokenBinding,
  type CsrfTokenService,
} from "./csrf-token.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const VERIFIED_CSRF_PROOF = Object.freeze({ csrfVerified: true as const });

export type CsrfBindingResolver = (request: Request) => CsrfTokenBinding;

export function createCsrfProtection(
  resolveBinding: CsrfBindingResolver,
  tokenService: Pick<CsrfTokenService, "verify"> = csrfTokenService,
): RequestHandler {
  return (request, _response, next) => {
    if (SAFE_METHODS.has(request.method)) {
      next();
      return;
    }

    try {
      const binding = resolveBinding(request);
      const origin = request.headers.origin;
      const fetchSite = request.headers["sec-fetch-site"];
      const submittedToken = request.headers[CSRF_HEADER_NAME];
      const cookieToken = readCookie(request, csrfCookieName(env.NODE_ENV));

      if (
        origin !== binding.audience ||
        fetchSite !== "same-origin" ||
        !tokenService.verify(cookieToken, submittedToken, binding)
      ) {
        next(new CsrfValidationError());
        return;
      }

      request.csrf = Object.freeze({ verified: true });
      next();
    } catch (error: unknown) {
      next(error);
    }
  };
}

export function verifiedCsrfProof(request: Request): {
  csrfVerified: true;
} {
  if (request.csrf?.verified !== true) {
    throw new CsrfValidationError();
  }

  return VERIFIED_CSRF_PROOF;
}
