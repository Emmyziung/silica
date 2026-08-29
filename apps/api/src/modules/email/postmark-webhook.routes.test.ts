import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import { errorHandler } from "../../middleware/error-handler.js";
import { PostmarkWebhookAuthenticator } from "./postmark-webhook.auth.js";
import { createPostmarkWebhookRouter } from "./postmark-webhook.routes.js";

function basic(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
}

function testApp(process: (input: unknown) => Promise<{ duplicate: boolean }>) {
  const app = express();
  app.use(express.json());
  app.use(
    "/webhooks",
    createPostmarkWebhookRouter({
      authenticator: new PostmarkWebhookAuthenticator({
        allowedIps: ["127.0.0.1"],
        password: "long-test-webhook-password",
        requireHttps: false,
        username: "test-webhook-user",
      }),
      service: { process },
    }),
  );
  app.use(errorHandler);

  return app;
}

describe("Postmark webhook route", () => {
  it("authenticates before forwarding a schema-valid payload", async () => {
    const process = vi.fn().mockResolvedValue({ duplicate: false });
    const response = await request(testApp(process))
      .post("/webhooks/postmark")
      .set(
        "Authorization",
        basic("test-webhook-user", "long-test-webhook-password"),
      )
      .send({ RecordType: "Delivery", MessageID: "message-id" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: { received: true, duplicate: false },
    });
    expect(process).toHaveBeenCalledWith({
      RecordType: "Delivery",
      MessageID: "message-id",
    });
  });

  it("returns the same unauthorized response for invalid Basic credentials", async () => {
    const process = vi.fn();
    const response = await request(testApp(process))
      .post("/webhooks/postmark")
      .set("Authorization", basic("test-webhook-user", "wrong-password"))
      .send({ RecordType: "Delivery", MessageID: "message-id" });

    expect(response.status).toBe(401);
    expect(response.body.error).toMatchObject({ code: "UNAUTHORIZED" });
    expect(process).not.toHaveBeenCalled();
  });
});
