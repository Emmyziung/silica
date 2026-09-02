import express, { type RequestHandler } from "express";
import request from "supertest";
import { UserRole } from "../../../generated/prisma/enums.js";
import { describe, expect, it, vi } from "vitest";

import { errorHandler } from "../../../middleware/error-handler.js";
import { requestLogger } from "../../../middleware/request-logger.js";
import { env } from "../../../config/env.js";
import { csrfCookieName } from "../csrf/csrf.constants.js";
import { csrfTokenService } from "../csrf/csrf-token.js";
import { createSessionRouter } from "./session.routes.js";
import type { SessionService } from "./session.service.js";

const ORIGIN = "http://greenfield.localhost:3000";
const SESSION_ID = "2e62c838-0be3-4455-b98e-e34d12d93f64";
const OTHER_SESSION_ID = "4d019e53-57ea-4635-8f50-9ea24c3c4c47";
const context = Object.freeze({
  sessionId: SESSION_ID,
  userId: "d3a9d266-1db8-4dc0-8e7e-b6933cc9c77f",
  schoolId: "08aa471e-1323-4eff-b729-251ee0ef9870",
  role: UserRole.TEACHER,
  passwordAuthenticatedAt: "2026-09-01T10:00:00.000Z",
  mfaAuthenticatedAt: null,
});

const authenticate: RequestHandler = (candidate, _response, next) => {
  Object.defineProperty(candidate, "auth", { value: context });
  next();
};

function application(service: Pick<SessionService, "listOwned" | "revokeAllOwned" | "revokeOwned">) {
  const app = express();

  app.use(requestLogger);
  app.use(express.json());
  app.use(createSessionRouter(() => ORIGIN, authenticate, service));
  app.use(errorHandler);

  return app;
}

function csrfProof(sessionId = SESSION_ID) {
  const token = csrfTokenService.issue({ audience: ORIGIN, sessionId });

  return {
    cookie: `${csrfCookieName(env.NODE_ENV)}=${token}`,
    token,
  };
}

describe("self-service session HTTP contract", () => {
  it("lists only explicit non-secret session fields", async () => {
    const service = {
      listOwned: vi.fn().mockResolvedValue([
        {
          id: SESSION_ID,
          createdAt: new Date("2026-09-01T10:00:00.000Z"),
          lastActivityAt: new Date("2026-09-01T10:01:00.000Z"),
          idleExpiresAt: new Date("2026-09-01T11:01:00.000Z"),
          absoluteExpiresAt: new Date("2026-09-01T22:00:00.000Z"),
          current: true,
        },
      ]),
      revokeOwned: vi.fn(),
      revokeAllOwned: vi.fn(),
    } as unknown as Pick<
      SessionService,
      "listOwned" | "revokeAllOwned" | "revokeOwned"
    >;
    const response = await request(application(service))
      .get("/auth/sessions")
      .expect(200)
      .expect("cache-control", "no-store");

    expect(response.body.data[0]).toEqual({
      id: SESSION_ID,
      createdAt: "2026-09-01T10:00:00.000Z",
      lastActivityAt: "2026-09-01T10:01:00.000Z",
      idleExpiresAt: "2026-09-01T11:01:00.000Z",
      absoluteExpiresAt: "2026-09-01T22:00:00.000Z",
      current: true,
    });
    expect(response.text).not.toMatch(/token|hash/iu);
  });

  it("requires a CSRF token bound to the current internal session ID", async () => {
    const revokeOwned = vi.fn().mockResolvedValue({
      revokedCurrentSession: false,
    });
    const service = {
      listOwned: vi.fn(),
      revokeOwned,
      revokeAllOwned: vi.fn(),
    } as unknown as Pick<
      SessionService,
      "listOwned" | "revokeAllOwned" | "revokeOwned"
    >;
    const wrongProof = csrfProof(OTHER_SESSION_ID);

    await request(application(service))
      .delete(`/auth/sessions/${OTHER_SESSION_ID}`)
      .set("cookie", wrongProof.cookie)
      .set("origin", ORIGIN)
      .set("sec-fetch-site", "same-origin")
      .set("x-csrf-token", wrongProof.token)
      .expect(403);
    expect(revokeOwned).not.toHaveBeenCalled();

    const proof = csrfProof();
    await request(application(service))
      .delete(`/auth/sessions/${OTHER_SESSION_ID}`)
      .set("cookie", proof.cookie)
      .set("origin", ORIGIN)
      .set("sec-fetch-site", "same-origin")
      .set("x-csrf-token", proof.token)
      .expect(200);
    expect(revokeOwned).toHaveBeenCalledWith(context, OTHER_SESSION_ID);
  });
});
