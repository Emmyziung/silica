import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { logger } from "../infrastructure/logging/logger.js";
import { errorHandler } from "./error-handler.js";
import { requestLogger } from "./request-logger.js";

const { logs } = vi.hoisted(() => ({ logs: [] as string[] }));

vi.mock("../config/env.js", async (importOriginal) => {
  const configuration = await importOriginal<typeof import("../config/env.js")>();
  return {
    ...configuration,
    env: { ...configuration.env, NODE_ENV: "production", LOG_LEVEL: "info" },
  };
});

vi.mock("../infrastructure/logging/logger.js", async (importOriginal) => {
  const logging = await importOriginal<typeof import("../infrastructure/logging/logger.js")>();
  return {
    ...logging,
    logger: logging.createLogger({ write: (line) => logs.push(line) }),
  };
});

describe("production operational logging", () => {
  beforeEach(() => {
    logs.length = 0;
  });

  it("logs a matched route and diagnostic error code without copying credentials or exceptions", async () => {
    const app = express();
    app.use(requestLogger, express.json());
    app.post("/accounts/:accountId", () => {
      throw Object.assign(new Error("fixture-exception", { cause: new Error("fixture-cause") }), {
        name: "PrismaClientKnownRequestError",
        code: "P2002",
        meta: { connection: "fixture-connection" },
      });
    });
    app.use(errorHandler);

    const response = await request(app)
      .post("/accounts/fixture-path?proof=fixture-query")
      .set("x-request-id", "fixture-request-id")
      .set("authorization", "Basic fixture-authorization")
      .set("cookie", "silica.session=fixture-cookie")
      .set("x-csrf-token", "fixture-csrf")
      .send({ password: "fixture-password", scores: [{ componentKey: "fixture-private-mark", score: 75 }],
        reason: "fixture-private-correction" })
      .expect(500);

    const requestId = response.headers["x-request-id"];
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/u);
    expect(response.body).toEqual({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected error occurred.",
        requestId,
      },
    });
    expect(response.headers.location).toBeUndefined();
    expect(logs.join("")).not.toContain("fixture-");
    expect(logs.map((line) => JSON.parse(line))).toEqual([expect.objectContaining({
      requestId,
      request: { method: "POST" },
      path: "/accounts/:accountId",
      response: { statusCode: 500 },
      error: { type: "PrismaClientKnownRequestError", code: "P2002" },
    })]);
  });

  it("limits process error logs to predefined error types and diagnostic codes", () => {
    logger.error({ err: Object.assign(new Error("fixture-message"), {
      name: "fixture-error-name",
      code: "fixture-code",
    }) }, "Process failed");

    expect(logs.join("")).not.toContain("fixture-");
    expect(logs.map((line) => JSON.parse(line))).toEqual([expect.objectContaining({
      err: { type: "Error" },
      msg: "Process failed",
    })]);
  });
});
