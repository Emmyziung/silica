import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import { errorHandler } from "../../middleware/error-handler.js";
import { requestLogger } from "../../middleware/request-logger.js";
import { createCsrfTokenController } from "../auth/csrf/csrf.controller.js";
import { csrfBindingForOrigin } from "../auth/login/login.controller.js";
import { createRegistrationRouter } from "./registration.routes.js";
import type { SchoolRegistrationService } from "./registration.service.js";

const ORIGIN = "http://localhost:3000";

function application(service: Pick<SchoolRegistrationService, "register" | "verifyEmail">) {
  const app = express();
  const binding = csrfBindingForOrigin(() => ORIGIN);

  app.use(requestLogger);
  app.use(express.json());
  app.get("/csrf-token", createCsrfTokenController(binding));
  app.use(createRegistrationRouter(() => ORIGIN, service));
  app.use(errorHandler);

  return app;
}

function setCookies(response: request.Response): string {
  const header = response.headers["set-cookie"] as string[] | undefined;
  const cookie = header?.[0]?.split(";", 1)[0];

  if (!cookie) {
    throw new Error("The CSRF cookie was not issued.");
  }

  return cookie;
}

describe("registration HTTP boundary", () => {
  it("derives CSRF proof server-side and never accepts it from the body", async () => {
    const register = vi.fn().mockResolvedValue({
      schoolId: "08aa471e-1323-4eff-b729-251ee0ef9870",
      status: "PENDING_EMAIL_VERIFICATION",
    });
    const verifyEmail = vi.fn();
    const app = application({
      register: register as unknown as SchoolRegistrationService["register"],
      verifyEmail:
        verifyEmail as unknown as SchoolRegistrationService["verifyEmail"],
    });
    const csrfResponse = await request(app).get("/csrf-token").expect(200);
    const csrfToken = csrfResponse.body.data.csrfToken as string;
    const body = {
      school: {
        name: "Greenfield School",
        slug: "greenfield",
        timezone: "Africa/Lagos",
      },
      administrator: {
        email: "admin@greenfield.example",
        password: "correct horse battery staple",
      },
    };

    await request(app)
      .post("/schools/register")
      .set("cookie", setCookies(csrfResponse))
      .set("origin", ORIGIN)
      .set("sec-fetch-site", "same-origin")
      .set("x-csrf-token", csrfToken)
      .send(body)
      .expect(202)
      .expect("cache-control", "no-store");

    expect(register).toHaveBeenCalledExactlyOnceWith(body, {
      csrfVerified: true,
    });
  });

  it("rejects an unsafe registration before service code without browser proof", async () => {
    const register = vi.fn();
    const app = application({
      register: register as unknown as SchoolRegistrationService["register"],
      verifyEmail: vi.fn() as unknown as SchoolRegistrationService["verifyEmail"],
    });

    const response = await request(app)
      .post("/schools/register")
      .send({})
      .expect(403);

    expect(response.body.error.code).toBe("CSRF_VALIDATION_FAILED");
    expect(register).not.toHaveBeenCalled();
  });
});
