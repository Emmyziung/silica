import { randomUUID } from "node:crypto";

import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Prisma } from "../../generated/prisma/client.js";
import {
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../generated/prisma/enums.js";
import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";
import { errorHandler } from "../../middleware/error-handler.js";
import { requestLogger } from "../../middleware/request-logger.js";
import {
  digestOpaqueToken,
  generateOpaqueToken,
} from "../../shared/crypto/opaque-token.js";
import { AccountSessionRepository } from "./credentials/account-session.repository.js";
import { createCredentialRouter } from "./credentials/credential.routes.js";
import { PasswordChangeService } from "./credentials/password-change.service.js";
import { AuthenticationFlowService } from "./flows/authentication-flow.service.js";
import { authenticationFlowRepository } from "./flows/authentication-flow.repository.js";
import { PrismaLoginRepository } from "./login/login.repository.js";
import { createLoginRouter } from "./login/login.routes.js";
import { LoginService } from "./login/login.service.js";
import { passwordAuthenticationService } from "./password/password-authentication.service.js";
import { hashPassword } from "./password/password.service.js";
import {
  PrismaSessionRepository,
  type SessionTransactionRunner,
} from "./sessions/session.repository.js";
import { createSessionRouter } from "./sessions/session.routes.js";
import { SessionService } from "./sessions/session.service.js";
import { createSessionAuthentication } from "./sessions/session.middleware.js";
import { inRolledBackTransaction } from "./sessions/session.integration.helpers.js";

const ORIGIN = "http://greenfield.localhost:3000";
const PASSWORD = "🌍".repeat(124) + "safe";
const NEW_PASSWORD = "a new private password for the browser integration test";
const NOW = new Date("2026-09-01T10:00:00.000Z");
let passwordHash: string;

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
});

afterAll(disconnectDatabase);

function cookieHeader(response: request.Response): string {
  const setCookies = response.headers["set-cookie"] as string[] | undefined;

  return (setCookies ?? [])
    .map((cookie) => cookie.split(";", 1)[0])
    .join("; ");
}

function buildApplication(
  transaction: Prisma.TransactionClient,
  schoolId: string,
) {
  const sessionRunner: SessionTransactionRunner = (
    _schoolId,
    operation,
    activeTransaction,
  ) => operation(activeTransaction ?? transaction);
  const sessions = new SessionService({
    generateId: randomUUID,
    generateToken: generateOpaqueToken,
    now: () => new Date(),
    repository: new PrismaSessionRepository(sessionRunner),
  });
  const login = new LoginService({
    flowService: new AuthenticationFlowService({
      repository: authenticationFlowRepository,
      generateId: randomUUID,
      generateToken: generateOpaqueToken,
      now: () => new Date(),
    }),
    now: () => new Date(),
    passwordService: passwordAuthenticationService,
    repository: new PrismaLoginRepository((_schoolId, operation) =>
      operation(transaction),
    ),
    sessionService: sessions,
  });
  const authenticate = createSessionAuthentication(() => schoolId, sessions);
  const app = express();

  app.use(requestLogger, express.json());
  app.use(
    createLoginRouter({
      resolveOrigin: () => ORIGIN,
      resolveSchoolId: () => schoolId,
      service: login,
    }),
  );
  app.use(createSessionRouter(() => ORIGIN, authenticate, sessions));
  app.use(createCredentialRouter(() => ORIGIN, authenticate, new PasswordChangeService({
    repository: new AccountSessionRepository(sessionRunner),
    acceptPassword: async (password) => String(password),
  })));
  app.use(errorHandler);

  return app;
}

describe("complete password-only browser session flow", () => {
  it("logs in, changes the password with session-bound CSRF, and logs out", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const suffix = randomUUID().slice(0, 8);
      const school = await transaction.school.create({
        data: {
          name: "HTTP Session School",
          slug: `http-session-${suffix}`,
          status: SchoolStatus.ACTIVE,
          timezone: "Africa/Lagos",
        },
      });
      const email = `teacher-${suffix}@example.test`;
      const user = await transaction.user.create({
        data: {
          schoolId: school.id,
          role: UserRole.TEACHER,
          status: UserStatus.ACTIVE,
          email,
          normalizedEmail: email,
          passwordHash,
          passwordChangedAt: NOW,
          emailVerifiedAt: NOW,
        },
      });
      const app = buildApplication(transaction, school.id);
      const csrfResponse = await request(app)
        .get("/auth/csrf-token")
        .expect(200);
      const initialCsrfToken = csrfResponse.body.data.csrfToken as string;
      const attackerChosenSession = "A".repeat(43);
      const loginResponse = await request(app)
        .post("/auth/login")
        .set(
          "cookie",
          `silica.sid=${attackerChosenSession}; ${cookieHeader(csrfResponse)}`,
        )
        .set("origin", ORIGIN)
        .set("sec-fetch-site", "same-origin")
        .set("x-csrf-token", initialCsrfToken)
        .send({ identifier: email, password: PASSWORD })
        .expect(200);
      const authenticatedCookies = cookieHeader(loginResponse);
      const authenticatedCsrfToken = loginResponse.body.data.csrfToken as string;
      const sessionId = loginResponse.body.data.session.id as string;
      const sessionToken = authenticatedCookies
        .split("; ")
        .find((cookie) => cookie.startsWith("silica.sid="))
        ?.slice("silica.sid=".length);

      expect(authenticatedCookies).toContain("silica.sid=");
      expect(sessionToken).toHaveLength(43);
      expect(sessionToken).not.toBe(attackerChosenSession);
      expect(String(loginResponse.headers["set-cookie"])).toContain("HttpOnly");
      expect(loginResponse.text).not.toContain(sessionToken);

      await request(app).get("/auth/me").expect(401);
      await request(app).get("/auth/me").set("cookie", authenticatedCookies)
        .expect(200, { data: { userId: user.id, schoolId: school.id, role: "TEACHER" } })
        .expect("cache-control", "no-store");

      const csrfResponses = await Promise.all([1, 2].map(() => request(app).get("/auth/session/csrf-token")
        .set("cookie", authenticatedCookies).expect(200).expect("cache-control", "no-store")));
      for (const response of csrfResponses) expect(response.body.data.csrfToken).toBe(authenticatedCsrfToken);

      const sessionsResponse = await request(app)
        .get("/auth/sessions")
        .set("cookie", authenticatedCookies)
        .expect(200);
      expect(sessionsResponse.body.data).toEqual([
        expect.objectContaining({ id: sessionId, current: true }),
      ]);

      const changePassword = (csrfToken: string) => request(app)
        .post("/auth/password/change")
        .set("cookie", authenticatedCookies)
        .set("origin", ORIGIN)
        .set("sec-fetch-site", "same-origin")
        .set("x-csrf-token", csrfToken)
        .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
      await changePassword(initialCsrfToken).expect(403);
      const change = await changePassword(authenticatedCsrfToken).expect(200).expect("cache-control", "no-store");
      const rotatedId = change.body.data.session.id as string;
      const newCookies = cookieHeader(change);
      expect(rotatedId).not.toBe(sessionId);
      expect(newCookies).not.toContain(sessionToken);
      await request(app).get("/auth/sessions").set("cookie", authenticatedCookies).expect(401);
      await request(app).get("/auth/sessions").set("cookie", newCookies).expect(200);
      await request(app)
        .post("/auth/logout")
        .set("cookie", newCookies)
        .set("origin", ORIGIN)
        .set("sec-fetch-site", "same-origin")
        .set("x-csrf-token", authenticatedCsrfToken)
        .expect(403);
      await request(app)
        .post("/auth/logout")
        .set("cookie", newCookies)
        .set("origin", ORIGIN)
        .set("sec-fetch-site", "same-origin")
        .set("x-csrf-token", change.body.data.csrfToken as string)
        .expect(200);
      await request(app)
        .get("/auth/me")
        .set("cookie", newCookies)
        .expect(401);

      const stored = await transaction.session.findUniqueOrThrow({
        where: { id: sessionId },
      });
      expect(stored.userId).toBe(user.id);
      expect(stored.revocationReason).toBe("ROTATED");
      await expect(transaction.session.findUniqueOrThrow({ where: { id: rotatedId } }))
        .resolves.toMatchObject({ revocationReason: "LOGOUT" });
      expect(Buffer.from(stored.tokenHash)).not.toEqual(
        digestOpaqueToken(attackerChosenSession),
      );
    });
  });
});
