import express, { type RequestHandler } from "express";
import request from "supertest";
import { UserRole } from "../../generated/prisma/enums.js";
import { describe, expect, it, vi } from "vitest";

import { env } from "../../config/env.js";
import { errorHandler } from "../../middleware/error-handler.js";
import { requestLogger } from "../../middleware/request-logger.js";
import { csrfCookieName } from "../auth/csrf/csrf.constants.js";
import { csrfTokenService } from "../auth/csrf/csrf-token.js";
import {
  createAccountActivationRouter,
  createTenantUserRouter,
} from "./tenant-user.routes.js";
import type { TenantUserService } from "./tenant-user.service.js";

const ORIGIN = "http://greenfield.localhost:3000";
const SCHOOL_ID = "08aa471e-1323-4eff-b729-251ee0ef9870";
const SESSION_ID = "2e62c838-0be3-4455-b98e-e34d12d93f64";
const USER_ID = "d3a9d266-1db8-4dc0-8e7e-b6933cc9c77f";
const context = Object.freeze({
  sessionId: SESSION_ID,
  userId: USER_ID,
  schoolId: SCHOOL_ID,
  role: UserRole.SCHOOL_ADMIN,
  passwordAuthenticatedAt: "2026-09-01T10:00:00.000Z",
  mfaAuthenticatedAt: "2026-09-01T10:01:00.000Z",
});

const authenticate: RequestHandler = (candidate, _response, next) => {
  Object.defineProperty(candidate, "auth", { value: context });
  next();
};

function proof(sessionId: string | null) {
  const token = csrfTokenService.issue({ audience: ORIGIN, sessionId });

  return {
    cookie: `${csrfCookieName(env.NODE_ENV)}=${token}`,
    token,
  };
}

function secure(requestBuilder: request.Test, csrf: ReturnType<typeof proof>) {
  return requestBuilder
    .set("cookie", csrf.cookie)
    .set("origin", ORIGIN)
    .set("sec-fetch-site", "same-origin")
    .set("x-csrf-token", csrf.token);
}

describe("tenant-user HTTP boundaries", () => {
  it("passes account activation only with server-derived public CSRF proof", async () => {
    const activate = vi.fn().mockResolvedValue({
      schoolId: SCHOOL_ID,
      userId: USER_ID,
      status: "ACTIVE",
    });
    const app = express();
    const body = { activationCredential: "opaque-client-body" };

    app.use(requestLogger, express.json(), (req, _res, next) => {
      Object.defineProperty(req, "tenant", { value: { id: SCHOOL_ID } });
      next();
    });
    app.use(
      createAccountActivationRouter(() => ORIGIN, {
        activate: activate as unknown as TenantUserService["activate"],
      }),
    );
    app.use(errorHandler);

    await secure(
      request(app).post("/auth/activate-account"),
      proof(null),
    )
      .send(body)
      .expect(200);
    expect(activate).toHaveBeenCalledExactlyOnceWith(
      body,
      { csrfVerified: true },
      SCHOOL_ID,
    );
  });

  it("derives tenant, actor, and session identity exclusively from auth context", async () => {
    const invite = vi.fn().mockResolvedValue({
      userId: "4d019e53-57ea-4635-8f50-9ea24c3c4c47",
      status: "INVITED",
    });
    const app = express();
    const checkRate = vi.fn(async () => {});
    const body = {
      email: "teacher@example.test",
      role: UserRole.TEACHER,
    };

    app.use(requestLogger, express.json());
    app.use(
      createTenantUserRouter(() => ORIGIN, authenticate, {
        invite: invite as unknown as TenantUserService["invite"],
      }, undefined, undefined, checkRate),
    );
    app.use(errorHandler);

    await secure(request(app).post("/users"), proof(SESSION_ID))
      .send(body)
      .expect(202);
    expect(invite).toHaveBeenCalledExactlyOnceWith(body, {
      actorUserId: USER_ID,
      schoolId: SCHOOL_ID,
      sessionId: SESSION_ID,
    });
    expect(checkRate).toHaveBeenCalledExactlyOnceWith(expect.anything(), "INVITATION");
  });
});
