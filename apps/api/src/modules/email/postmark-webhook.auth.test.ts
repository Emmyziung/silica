import { describe, expect, it } from "vitest";

import {
  InvalidPostmarkWebhookRequestError,
  PostmarkWebhookAuthenticator,
} from "./postmark-webhook.auth.js";

function basic(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
}

describe("Postmark webhook authentication", () => {
  const authenticator = new PostmarkWebhookAuthenticator({
    allowedIps: ["3.134.147.250"],
    username: "postmark-user",
    password: "a-long-webhook-password",
    requireHttps: true,
  });

  it("requires HTTPS, the allowlisted network address, and both credentials", () => {
    expect(() =>
      authenticator.authenticate({
        authorization: basic("postmark-user", "a-long-webhook-password"),
        clientIp: "3.134.147.250",
        secure: true,
      }),
    ).not.toThrow();

    for (const candidate of [
      {
        authorization: basic("wrong-user", "a-long-webhook-password"),
        clientIp: "3.134.147.250",
        secure: true,
      },
      {
        authorization: basic("postmark-user", "wrong-password"),
        clientIp: "3.134.147.250",
        secure: true,
      },
      {
        authorization: basic("postmark-user", "a-long-webhook-password"),
        clientIp: "203.0.113.7",
        secure: true,
      },
      {
        authorization: basic("postmark-user", "a-long-webhook-password"),
        clientIp: "3.134.147.250",
        secure: false,
      },
    ]) {
      expect(() => authenticator.authenticate(candidate)).toThrow(
        InvalidPostmarkWebhookRequestError,
      );
    }
  });

  it("normalizes IPv4-mapped addresses", () => {
    expect(() =>
      authenticator.authenticate({
        authorization: basic("postmark-user", "a-long-webhook-password"),
        clientIp: "::ffff:3.134.147.250",
        secure: true,
      }),
    ).not.toThrow();
  });
});
