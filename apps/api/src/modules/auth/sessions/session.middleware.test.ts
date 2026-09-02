import type { NextFunction, Request, Response } from "express";
import { UserRole } from "../../../generated/prisma/enums.js";
import { describe, expect, it, vi } from "vitest";

import { env } from "../../../config/env.js";
import { sessionCookieName } from "./session.constants.js";
import {
  createSessionAuthentication,
  tenantSessionSchool,
} from "./session.middleware.js";

const SCHOOL_ID = "08aa471e-1323-4eff-b729-251ee0ef9870";
const context = Object.freeze({
  sessionId: "2e62c838-0be3-4455-b98e-e34d12d93f64",
  userId: "d3a9d266-1db8-4dc0-8e7e-b6933cc9c77f",
  schoolId: SCHOOL_ID,
  role: UserRole.TEACHER,
  passwordAuthenticatedAt: "2026-09-01T10:00:00.000Z",
  mfaAuthenticatedAt: null,
});

function request(): Request {
  const log = { child: vi.fn() };
  log.child.mockReturnValue(log);

  return {
    headers: {
      cookie: `${sessionCookieName(env.NODE_ENV)}=${"A".repeat(43)}`,
    },
    log,
    tenant: {
      id: SCHOOL_ID,
      name: "Greenfield",
      slug: "greenfield",
      timezone: "Africa/Lagos",
    },
  } as unknown as Request;
}

function response(): Response {
  return {
    clearCookie: vi.fn().mockReturnThis(),
  } as unknown as Response;
}

describe("session authentication middleware", () => {
  it("attaches an immutable context without attaching the cookie token", async () => {
    const candidate = request();
    const nextMock = vi.fn();
    const next = nextMock as unknown as NextFunction;
    const service = { resolve: vi.fn().mockResolvedValue(context) };

    await createSessionAuthentication(tenantSessionSchool, service)(
      candidate,
      response(),
      next,
    );

    expect(service.resolve).toHaveBeenCalledWith("A".repeat(43), SCHOOL_ID);
    expect(candidate.auth).toBe(context);
    expect(candidate.auth).not.toHaveProperty("token");
    expect(() => Object.assign(candidate, { auth: undefined })).toThrow();
    expect(nextMock).toHaveBeenCalledWith();
  });

  it("clears both authentication cookies and returns one generic error when invalid", async () => {
    const candidate = request();
    const reply = response();
    const nextMock = vi.fn();
    const next = nextMock as unknown as NextFunction;
    const service = { resolve: vi.fn().mockResolvedValue(null) };

    await createSessionAuthentication(tenantSessionSchool, service)(
      candidate,
      reply,
      next,
    );

    expect(reply.clearCookie).toHaveBeenCalledTimes(2);
    expect(nextMock.mock.calls[0]?.[0]).toMatchObject({
      code: "UNAUTHORIZED",
      statusCode: 401,
    });
  });
});
