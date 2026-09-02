import type { CookieOptions, Response } from "express";

import { env } from "../../../config/env.js";
import { sessionCookieName } from "./session.constants.js";

export function sessionCookieOptions(
  nodeEnvironment: string = env.NODE_ENV,
): CookieOptions {
  return {
    httpOnly: true,
    path: "/",
    sameSite: "lax",
    secure: nodeEnvironment === "production",
  };
}

export function setSessionCookie(response: Response, token: string): void {
  response.cookie(sessionCookieName(env.NODE_ENV), token, sessionCookieOptions());
}

export function clearSessionCookie(response: Response): void {
  response.clearCookie(sessionCookieName(env.NODE_ENV), sessionCookieOptions());
}
