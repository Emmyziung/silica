import { describe, expect, it } from "vitest";

import { csrfCookieOptions } from "../csrf/csrf-cookie.js";
import {
  csrfCookieName,
  PRODUCTION_CSRF_COOKIE_NAME,
} from "../csrf/csrf.constants.js";
import { sessionCookieOptions } from "./session-cookie.js";
import {
  PRODUCTION_SESSION_COOKIE_NAME,
  sessionCookieName,
} from "./session.constants.js";

describe("authentication cookie policy", () => {
  it("uses the exact host-only production session cookie", () => {
    expect(sessionCookieName("production")).toBe(
      PRODUCTION_SESSION_COOKIE_NAME,
    );
    expect(PRODUCTION_SESSION_COOKIE_NAME).toBe("__Host-silica.sid");
    expect(sessionCookieOptions("production")).toEqual({
      httpOnly: true,
      path: "/",
      sameSite: "lax",
      secure: true,
    });
    expect(sessionCookieOptions("production")).not.toHaveProperty("domain");
    expect(sessionCookieOptions("production")).not.toHaveProperty("maxAge");
  });

  it("uses a signed double-submit companion cookie without a Domain", () => {
    expect(csrfCookieName("production")).toBe(PRODUCTION_CSRF_COOKIE_NAME);
    expect(PRODUCTION_CSRF_COOKIE_NAME).toBe("__Host-silica.csrf");
    expect(csrfCookieOptions("production")).toEqual({
      httpOnly: false,
      path: "/",
      sameSite: "lax",
      secure: true,
    });
    expect(csrfCookieOptions("production")).not.toHaveProperty("domain");
  });
});
