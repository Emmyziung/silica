import express, { type RequestHandler } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import { env } from "../../config/env.js";
import { UserRole } from "../../generated/prisma/enums.js";
import { errorHandler } from "../../middleware/error-handler.js";
import { requestLogger } from "../../middleware/request-logger.js";
import { csrfCookieName } from "../auth/csrf/csrf.constants.js";
import { csrfTokenService } from "../auth/csrf/csrf-token.js";
import { createSchoolApprovalRouter } from "./school-approval.routes.js";

const ORIGIN = "http://localhost:3000";
const SESSION_ID = "853ca77a-89bd-4f50-afbf-2ed3ba0b6c08";
const USER_ID = "fbf9114a-211c-4621-b6e2-273247482af5";
const SCHOOL_ID = "5f977ca5-e7df-4e8b-ad09-e4a8f214c953";
const OTHER_SESSION_ID = "b127b058-8885-449e-9667-a39483390d98";

function buildApp(role: UserRole) {
  const app = express();
  const approve = vi.fn().mockResolvedValue({ schoolId: SCHOOL_ID });
  const checkRate = vi.fn(async () => {});
  const authenticate: RequestHandler = (incoming, _res, next) => {
    Object.defineProperty(incoming, "auth", {
      value: { sessionId: SESSION_ID, userId: USER_ID, role },
    });
    next();
  };
  app.use(requestLogger, express.json());
  app.use(createSchoolApprovalRouter(() => ORIGIN, authenticate, { approve }, checkRate));
  app.use(errorHandler);
  return { app, approve, checkRate };
}

function approvalRequest(app: express.Express, sessionId = SESSION_ID, origin = ORIGIN) {
  const token = csrfTokenService.issue({ audience: ORIGIN, sessionId });
  return request(app)
    .post(`/schools/${SCHOOL_ID}/approve`)
    .set("cookie", `${csrfCookieName(env.NODE_ENV)}=${token}`)
    .set("origin", origin)
    .set("sec-fetch-site", "same-origin")
    .set("x-csrf-token", token);
}

describe("school approval HTTP boundaries", () => {
  it("rejects an unrelated CSRF session, a foreign origin, and a school-admin role", async () => {
    const platform = buildApp(UserRole.PLATFORM_ADMIN);
    await approvalRequest(platform.app, OTHER_SESSION_ID).send({}).expect(403);
    await approvalRequest(platform.app, SESSION_ID, "https://other.example.test")
      .send({}).expect(403);
    expect(platform.approve).not.toHaveBeenCalled();
    expect(platform.checkRate).not.toHaveBeenCalled();

    const tenant = buildApp(UserRole.SCHOOL_ADMIN);
    await approvalRequest(tenant.app).send({}).expect(403);
    expect(tenant.approve).not.toHaveBeenCalled();
  });

  it("uses the authenticated actor and route school for a JSON approval request", async () => {
    const { app, approve, checkRate } = buildApp(UserRole.PLATFORM_ADMIN);
    await approvalRequest(app).type("text/plain").send("approve").expect(415);
    expect(approve).not.toHaveBeenCalled();

    await approvalRequest(app)
      .send({ actorUserId: SCHOOL_ID, sessionId: OTHER_SESSION_ID, schoolId: USER_ID })
      .expect(200)
      .expect("cache-control", "no-store")
      .expect({ data: { schoolId: SCHOOL_ID } });
    expect(approve).toHaveBeenCalledExactlyOnceWith({
      actorUserId: USER_ID,
      sessionId: SESSION_ID,
      schoolId: SCHOOL_ID,
    });
    expect(checkRate).toHaveBeenCalledExactlyOnceWith(expect.anything(), "PLATFORM_ACTION");
  });
});
