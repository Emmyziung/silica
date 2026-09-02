import express from "express";
import request from "supertest";
import { UserRole } from "../../../generated/prisma/enums.js";
import { describe, expect, it, vi } from "vitest";

import { errorHandler } from "../../../middleware/error-handler.js";
import { requestLogger } from "../../../middleware/request-logger.js";
import { createLoginRouter } from "./login.routes.js";
import type { LoginService } from "./login.service.js";

const ORIGIN = "http://localhost:3000";
const SCHOOL_ID = "08aa471e-1323-4eff-b729-251ee0ef9870";
const SESSION_ID = "2e62c838-0be3-4455-b98e-e34d12d93f64";

function application(login: ReturnType<typeof vi.fn>) {
  const app = express();

  app.use(requestLogger);
  app.use(express.json());
  app.use(
    createLoginRouter({
      resolveOrigin: () => ORIGIN,
      resolveSchoolId: () => SCHOOL_ID,
      service: {
        login: login as unknown as LoginService["login"],
      },
    }),
  );
  app.use(errorHandler);

  return app;
}

function cookies(response: request.Response): string[] {
  const header = response.headers["set-cookie"] as string[] | string | undefined;

  return typeof header === "string" ? [header] : (header ?? []);
}

async function csrf(app: ReturnType<typeof application>) {
  const response = await request(app).get("/auth/csrf-token").expect(200);
  const csrfToken = response.body.data.csrfToken as string;
  const csrfCookie = cookies(response)[0]?.split(";", 1)[0];

  if (!csrfCookie) {
    throw new Error("The CSRF endpoint did not set its cookie.");
  }

  return { csrfCookie, csrfToken };
}

describe("login HTTP contract", () => {
  it("rotates to an HttpOnly opaque session cookie after password-only login", async () => {
    const login = vi.fn().mockResolvedValue({
      status: "AUTHENTICATED",
      session: {
        token: "S".repeat(43),
        idleExpiresAt: "2026-09-01T11:00:00.000Z",
        absoluteExpiresAt: "2026-09-01T22:00:00.000Z",
        context: {
          sessionId: SESSION_ID,
          userId: "d3a9d266-1db8-4dc0-8e7e-b6933cc9c77f",
          schoolId: SCHOOL_ID,
          role: UserRole.TEACHER,
          passwordAuthenticatedAt: "2026-09-01T10:00:00.000Z",
          mfaAuthenticatedAt: null,
        },
      },
    });
    const app = application(login);
    const proof = await csrf(app);
    const response = await request(app)
      .post("/auth/login")
      .set("cookie", proof.csrfCookie)
      .set("origin", ORIGIN)
      .set("sec-fetch-site", "same-origin")
      .set("x-csrf-token", proof.csrfToken)
      .send({ identifier: "teacher@example.test", password: "password" })
      .expect(200)
      .expect("cache-control", "no-store")
      .expect("referrer-policy", "no-referrer");

    expect(response.body.data).toMatchObject({
      status: "AUTHENTICATED",
      session: { id: SESSION_ID, role: UserRole.TEACHER },
    });
    expect(response.body.data).not.toHaveProperty("token");
    expect(cookies(response)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^silica\.sid=S{43}; Path=\/; HttpOnly; SameSite=Lax$/u,
        ),
        expect.stringMatching(/^silica\.csrf=/u),
      ]),
    );
  });

  it("returns an administrator pre-auth flow without creating a session cookie", async () => {
    const login = vi.fn().mockResolvedValue({
      status: "PRE_AUTHENTICATION_REQUIRED",
      next: "MFA",
      availableFactors: { passkey: true, totp: false },
      flow: {
        id: "4d019e53-57ea-4635-8f50-9ea24c3c4c47",
        token: "F".repeat(43),
        expiresAt: new Date("2026-09-01T10:05:00.000Z"),
      },
    });
    const app = application(login);
    const proof = await csrf(app);
    const response = await request(app)
      .post("/auth/login")
      .set("cookie", proof.csrfCookie)
      .set("origin", ORIGIN)
      .set("sec-fetch-site", "same-origin")
      .set("x-csrf-token", proof.csrfToken)
      .send({ identifier: "admin@example.test", password: "password" })
      .expect(200);

    expect(response.body.data).toMatchObject({
      status: "PRE_AUTHENTICATION_REQUIRED",
      next: "MFA",
      flow: { token: "F".repeat(43) },
    });
    expect(cookies(response).some((cookie) => cookie.startsWith("silica.sid="))).toBe(
      false,
    );
  });

  it("rejects login before service code when browser request proofs are missing", async () => {
    const login = vi.fn();
    const response = await request(application(login))
      .post("/auth/login")
      .send({ identifier: "teacher@example.test", password: "password" })
      .expect(403);

    expect(response.body.error.code).toBe("CSRF_VALIDATION_FAILED");
    expect(login).not.toHaveBeenCalled();
  });

  it("rejects a non-JSON login payload after validating browser proof", async () => {
    const login = vi.fn();
    const app = application(login);
    const proof = await csrf(app);
    const response = await request(app)
      .post("/auth/login")
      .set("cookie", proof.csrfCookie)
      .set("origin", ORIGIN)
      .set("sec-fetch-site", "same-origin")
      .set("x-csrf-token", proof.csrfToken)
      .set("content-type", "text/plain")
      .send("identifier=teacher")
      .expect(415);

    expect(response.body.error.code).toBe("UNSUPPORTED_MEDIA_TYPE");
    expect(login).not.toHaveBeenCalled();
  });
});
