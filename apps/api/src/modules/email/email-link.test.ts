import { describe, expect, it } from "vitest";

import {
  buildPlatformAuthenticationLink,
  buildPublicAuthenticationLink,
  buildTenantAuthenticationLink,
} from "./email-link.js";

const secrets = {
  challengeId: "challenge-id",
  challengeSecret: "challenge-secret",
  flowId: "flow-id",
  flowToken: "flow-token",
};

describe("authentication email links", () => {
  it("places every client-submitted credential in the URL fragment", () => {
    const link = new URL(
      buildPublicAuthenticationLink("verify-email", secrets),
    );

    expect(link.origin).toBe("http://public.localhost:3000");
    expect(link.pathname).toBe("/verify-email");
    expect(link.search).toBe("");
    expect(link.hash).toContain("challenge_secret=challenge-secret");
    expect(link.hash).toContain("flow_token=flow-token");
  });

  it("binds operator recovery links to the operator origin", () => {
    const link = new URL(buildPlatformAuthenticationLink("reset-password", secrets));
    expect(link.origin).toBe("http://operator.localhost:3000");
    expect(link.pathname).toBe("/reset-password");
  });

  it("derives tenant links only from the configured origin template", () => {
    const link = new URL(
      buildTenantAuthenticationLink(
        "greenfield-school",
        "activate-account",
        secrets,
      ),
    );

    expect(link.origin).toBe("http://greenfield-school.localhost:3000");
    expect(link.pathname).toBe("/activate-account");
  });
});
