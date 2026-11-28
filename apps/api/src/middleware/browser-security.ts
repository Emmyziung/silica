import type { RequestHandler } from "express";

import { protectAuthenticationResponse } from "../modules/auth/auth-response.js";
import { ERROR_CODES } from "../shared/errors/error-codes.js";
import { ForbiddenError } from "../shared/errors/http-errors.js";

const CONTENT_SECURITY_POLICY = "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

export const browserSecurityHeaders: RequestHandler = (_request, response, next) => {
  response.setHeader("Content-Security-Policy", CONTENT_SECURITY_POLICY);
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  next();
};

export const disableApiCaching: RequestHandler = (_request, response, next) => {
  protectAuthenticationResponse(response);
  next();
};

export const strictTransportSecurity: RequestHandler = (request, response, next) => {
  if (request.secure) response.setHeader("Strict-Transport-Security", "max-age=31536000");
  next();
};

export const requireHttps: RequestHandler = (request, _response, next) => {
  if (!request.secure) {
    return next(new ForbiddenError({ code: ERROR_CODES.HTTPS_REQUIRED, message: "HTTPS is required." }));
  }
  return next();
};
