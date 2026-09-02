import { AuthenticationFlowPurpose } from "../../../generated/prisma/enums.js";
import { describe, expect, it, vi } from "vitest";

import type {
  AuthenticationFlowRepository,
  ReplaceAuthenticationFlowInput,
} from "./authentication-flow.repository.js";
import {
  AuthenticationFlowService,
  InvalidAuthenticationFlowError,
} from "./authentication-flow.service.js";

describe("authentication flow service", () => {
  it("issues a purpose-bound flow with the required lifetime and token digest", async () => {
    let persisted: ReplaceAuthenticationFlowInput | undefined;
    const repository: AuthenticationFlowRepository = {
      replace: vi.fn(async (input) => {
        persisted = input;
      }),
      consume: vi.fn(),
    };
    const now = new Date("2026-08-28T12:00:00.000Z");
    const service = new AuthenticationFlowService({
      repository,
      generateId: () => "2e62c838-0be3-4455-b98e-e34d12d93f64",
      generateToken: () => "A".repeat(43),
      now: () => now,
    });

    const issued = await service.issue({
      userId: "d3a9d266-1db8-4dc0-8e7e-b6933cc9c77f",
      schoolId: "08aa471e-1323-4eff-b729-251ee0ef9870",
      purpose: AuthenticationFlowPurpose.LOGIN,
      passwordAuthenticatedAt: now,
    });

    expect(issued).toEqual({
      id: "2e62c838-0be3-4455-b98e-e34d12d93f64",
      token: "A".repeat(43),
      expiresAt: new Date("2026-08-28T12:05:00.000Z"),
    });
    expect(persisted).toMatchObject({
      id: issued.id,
      purpose: AuthenticationFlowPurpose.LOGIN,
      passwordAuthenticatedAt: now,
      createdAt: now,
      expiresAt: issued.expiresAt,
    });
    expect(persisted?.tokenDigest).toHaveLength(32);
    expect(persisted?.tokenDigest.toString("utf8")).not.toContain(issued.token);
  });

  it("returns one generic error for malformed or rejected flows", async () => {
    const repository: AuthenticationFlowRepository = {
      replace: vi.fn(),
      consume: vi.fn().mockResolvedValue({ status: "REJECTED" }),
    };
    const service = new AuthenticationFlowService({
      repository,
      generateId: vi.fn(),
      generateToken: vi.fn(),
      now: () => new Date(),
    });

    await expect(
      service.consume({
        id: "not-a-uuid",
        token: "invalid",
        schoolId: "08aa471e-1323-4eff-b729-251ee0ef9870",
        purpose: AuthenticationFlowPurpose.LOGIN,
      }),
    ).rejects.toBeInstanceOf(InvalidAuthenticationFlowError);
    await expect(
      service.consume({
        id: "2e62c838-0be3-4455-b98e-e34d12d93f64",
        token: "A".repeat(43),
        schoolId: "08aa471e-1323-4eff-b729-251ee0ef9870",
        purpose: AuthenticationFlowPurpose.LOGIN,
      }),
    ).rejects.toBeInstanceOf(InvalidAuthenticationFlowError);
  });
});
