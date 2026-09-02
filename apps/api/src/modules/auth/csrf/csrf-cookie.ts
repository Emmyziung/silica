import type { CookieOptions, Response } from "express";

import { env } from "../../../config/env.js";
import { csrfCookieName } from "./csrf.constants.js";

export function csrfCookieOptions(
  nodeEnvironment: string = env.NODE_ENV,
): CookieOptions {
  return {
    httpOnly: false,
    path: "/",
    sameSite: "lax",
    secure: nodeEnvironment === "production",
  };
}

export function setCsrfCookie(response: Response, token: string): void {
  response.cookie(csrfCookieName(env.NODE_ENV), token, csrfCookieOptions());
}

export function clearCsrfCookie(response: Response): void {
  response.clearCookie(csrfCookieName(env.NODE_ENV), csrfCookieOptions());
}
