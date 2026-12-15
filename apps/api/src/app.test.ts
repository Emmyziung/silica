import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";

import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { errorHandler } from "./middleware/error-handler.js";
import { requestLogger } from "./middleware/request-logger.js";

describe("API application", () => {
  it("returns the health response using the success envelope", async () => {
    const response = await request(createApp())
      .get("/health")
      .set("x-request-id", "health-test")
      .expect(200)
      .expect("x-request-id", "health-test");

    expect(response.body).toEqual({
      data: {
        status: "ok",
      },
    });
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });

  it("generates a request ID when the client does not provide one", async () => {
    const response = await request(createApp()).get("/health").expect(200);

    expect(response.headers["x-request-id"]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("returns unmatched routes using the error envelope", async () => {
    const response = await request(createApp())
      .get("/missing")
      .set("x-request-id", "not-found-test")
      .expect(404);

    expect(response.body).toEqual({
      error: {
        code: "ROUTE_NOT_FOUND",
        message: "The requested route was not found.",
        requestId: "not-found-test",
      },
    });
  });

  it("returns malformed JSON as a safe bad-request response", async () => {
    const response = await request(createApp())
      .post("/health")
      .set("content-type", "application/json")
      .set("x-request-id", "invalid-json-test")
      .send('{"broken":')
      .expect(400);

    expect(response.body).toEqual({
      error: {
        code: "BAD_REQUEST",
        message: "The request body contains invalid JSON.",
        requestId: "invalid-json-test",
      },
    });
  });

  it("does not expose unexpected error details", async () => {
    const app = express();

    app.disable("x-powered-by");
    app.use(requestLogger);
    app.get("/failure", () => {
      throw new Error("SENSITIVE_INTERNAL_DETAIL");
    });
    app.use(errorHandler);

    const response = await request(app)
      .get("/failure")
      .set("x-request-id", "failure-test")
      .expect(500);

    expect(response.body).toEqual({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected error occurred.",
        requestId: "failure-test",
      },
    });
    expect(response.text).not.toContain("SENSITIVE_INTERNAL_DETAIL");
  });

  it.each([
    ["patch", "/api/v1/users/4d019e53-57ea-4635-8f50-9ea24c3c4c47/role"],
    ["post", "/api/v1/users/4d019e53-57ea-4635-8f50-9ea24c3c4c47/suspend"],
    ["post", "/api/v1/users/4d019e53-57ea-4635-8f50-9ea24c3c4c47/resend-activation"],
    ["post", "/api/v1/platform/schools/08aa471e-1323-4eff-b729-251ee0ef9870/suspend"],
  ] as const)("requires authentication for %s %s", async (method, path) => {
    const app = createApp({
      allowDevelopmentTenantHeader: true,
      schoolRepository: { findActiveBySlug: async () => ({
        id: "08aa471e-1323-4eff-b729-251ee0ef9870", slug: "greenfield", name: "Greenfield", timezone: "Africa/Lagos",
      }) },
    });
    const call = request(app)[method](path).set("x-school-slug", "greenfield");
    if (path.startsWith("/api/v1/platform/")) call.set("host", new URL(env.PLATFORM_APP_ORIGIN).host);
    await call.send({})
      .expect(401).expect("cache-control", "no-store");
  });
});
