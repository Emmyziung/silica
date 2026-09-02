import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";

import { env } from "../../../config/env.js";
import { csrfCookieName } from "./csrf.constants.js";
import { createCsrfProtection, verifiedCsrfProof } from "./csrf.middleware.js";

const audience = "https://greenfield.schools.example.test";
const binding = { audience, sessionId: null };

function request(method = "POST"): Request {
  return {
    method,
    headers: {
      cookie: `${csrfCookieName(env.NODE_ENV)}=signed-token`,
      origin: audience,
      "sec-fetch-site": "same-origin",
      "x-csrf-token": "signed-token",
    },
  } as unknown as Request;
}

describe("CSRF request protection", () => {
  it("requires the exact origin, same-origin Fetch Metadata, and matching signed tokens", () => {
    const candidate = request();
    const nextMock = vi.fn();
    const next = nextMock as unknown as NextFunction;
    const tokenService = { verify: vi.fn().mockReturnValue(true) };
    const middleware = createCsrfProtection(() => binding, tokenService);

    middleware(candidate, {} as Response, next);

    expect(tokenService.verify).toHaveBeenCalledWith(
      "signed-token",
      "signed-token",
      binding,
    );
    expect(verifiedCsrfProof(candidate)).toEqual({ csrfVerified: true });
    expect(nextMock).toHaveBeenCalledWith();
  });

  it("fails closed when Origin or Sec-Fetch-Site is absent or cross-site", () => {
    const tokenService = { verify: vi.fn().mockReturnValue(true) };

    for (const headers of [
      { origin: undefined },
      { "sec-fetch-site": undefined },
      { "sec-fetch-site": "cross-site" },
    ]) {
      const candidate = request();
      Object.assign(candidate.headers, headers);
      const nextMock = vi.fn();
      const next = nextMock as unknown as NextFunction;

      createCsrfProtection(() => binding, tokenService)(
        candidate,
        {} as Response,
        next,
      );

      expect(nextMock.mock.calls[0]?.[0]).toMatchObject({
        code: "CSRF_VALIDATION_FAILED",
        statusCode: 403,
      });
    }
  });

  it("does not demand a CSRF token for safe methods", () => {
    const nextMock = vi.fn();
    const next = nextMock as unknown as NextFunction;
    const resolveBinding = vi.fn(() => binding);
    const tokenService = { verify: vi.fn() };

    createCsrfProtection(resolveBinding, tokenService)(
      request("GET"),
      {} as Response,
      next,
    );

    expect(resolveBinding).not.toHaveBeenCalled();
    expect(tokenService.verify).not.toHaveBeenCalled();
    expect(nextMock).toHaveBeenCalledWith();
  });
});
