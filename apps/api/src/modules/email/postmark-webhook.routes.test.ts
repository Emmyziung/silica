import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import { errorHandler } from "../../middleware/error-handler.js";
import type { BoundaryAuditor } from "../auth/security-audit/boundary-audit.js";
import { PostmarkWebhookAuthenticator } from "./postmark-webhook.auth.js";
import { createPostmarkWebhookRouter } from "./postmark-webhook.routes.js";

function basic(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
}

function testApp(process: (input: unknown) => Promise<{ duplicate: boolean }>, audit?: BoundaryAuditor) {
  const app = express();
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
    }, audit),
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
    const record = vi.fn(async () => {});
    const response = await request(testApp(process, { record }))
      .post("/webhooks/postmark")
      .set("Authorization", basic("test-webhook-user", "wrong-password"))
      .send({ RecordType: "Delivery", MessageID: "message-id" });

    expect(response.status).toBe(401);
    expect(response.body.error).toMatchObject({ code: "UNAUTHORIZED" });
    expect(process).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledExactlyOnceWith({
      reason: "postmark_authentication_rejected", address: expect.any(String), schoolId: null,
    });
  });

  it("authenticates before parsing and audits malformed authenticated payloads", async () => {
    const process = vi.fn();
    const record = vi.fn(async () => {});
    const app = testApp(process, { record });
    const body = '{"sensitive_test_value":';
    await request(app).post("/webhooks/postmark").set("Content-Type", "application/json").send(body).expect(401);
    const response = await request(app).post("/webhooks/postmark")
      .set("Authorization", basic("test-webhook-user", "long-test-webhook-password"))
      .set("Content-Type", "application/json").send(body).expect(400).expect("cache-control", "no-store");

    expect(process).not.toHaveBeenCalled();
    expect(record.mock.calls).toEqual([
      [expect.objectContaining({ reason: "postmark_authentication_rejected" })],
      [expect.objectContaining({ reason: "postmark_payload_rejected" })],
    ]);
    expect(response.text).not.toContain("sensitive_test_value");
  });

  it("preserves the denial if the audit store is unavailable", async () => {
    const process = vi.fn();
    const record = vi.fn().mockRejectedValue(new Error("audit store unavailable"));
    const response = await request(testApp(process, { record })).post("/webhooks/postmark").send({}).expect(401);

    expect(response.body.error).toMatchObject({ code: "UNAUTHORIZED" });
    expect(process).not.toHaveBeenCalled();
    expect(response.text).not.toContain("audit store unavailable");
  });
});
