import { AuthenticationChallengePurpose } from "../../../generated/prisma/enums.js";
import { describe, expect, it, vi } from "vitest";

import { VersionedHmacKeyRing } from "../../../shared/crypto/versioned-hmac.js";
import type {
  AuthenticationChallengeRepository,
  ReplaceAuthenticationChallengeInput,
} from "./authentication-challenge.repository.js";
import {
  AuthenticationChallengeService,
  InvalidAuthenticationChallengeError,
} from "./authentication-challenge.service.js";

const keyRing = new VersionedHmacKeyRing(
  `v1=${Buffer.alloc(32, 9).toString("base64url")}`,
);

describe("authentication challenge service", () => {
  it("persists only a bound digest of a 24-hour verification token", async () => {
    let persisted: ReplaceAuthenticationChallengeInput | undefined;
    const repository: AuthenticationChallengeRepository = {
      replace: vi.fn(async (input) => {
        persisted = input;
      }),
      consume: vi.fn(),
    };
    const now = new Date("2026-08-28T12:00:00.000Z");
    const service = new AuthenticationChallengeService({
      repository,
      keyRing,
      generateId: () => "638ad275-45f7-4b02-a1c6-8a137cc27a17",
      generateToken: () => "A".repeat(43),
      generateCode: () => "00123456",
      now: () => now,
    });

    const issued = await service.issueToken({
      flowId: "a94e6f72-ac85-4dbf-988d-b0d0e40e5a0f",
      flowExpiresAt: new Date("2026-08-29T12:00:00.000Z"),
      userId: "094872b4-cec0-417d-84a6-9b6bdf9c02f6",
      schoolId: "24f6babb-d5eb-4e93-b2d5-c257d31a14e1",
      purpose: AuthenticationChallengePurpose.SCHOOL_EMAIL_VERIFICATION,
      target: "owner@example.test",
    });

    expect(issued).toEqual({
      id: "638ad275-45f7-4b02-a1c6-8a137cc27a17",
      secret: "A".repeat(43),
      expiresAt: new Date("2026-08-29T12:00:00.000Z"),
    });
    expect(persisted).toMatchObject({
      secretKeyVersion: null,
      expiresAt: issued.expiresAt,
    });
    expect(persisted?.secretDigest).toHaveLength(32);
    expect(persisted?.targetDigest).toHaveLength(32);
    expect(persisted?.secretDigest.toString("utf8")).not.toContain(
      issued.secret,
    );
  });

  it("protects short email codes with the active key version", async () => {
    let persisted: ReplaceAuthenticationChallengeInput | undefined;
    const repository: AuthenticationChallengeRepository = {
      replace: vi.fn(async (input) => {
        persisted = input;
      }),
      consume: vi.fn(),
    };
    const now = new Date("2026-08-28T12:00:00.000Z");
    const service = new AuthenticationChallengeService({
      repository,
      keyRing,
      generateId: () => "638ad275-45f7-4b02-a1c6-8a137cc27a17",
      generateToken: vi.fn(),
      generateCode: () => "00123456",
      now: () => now,
    });

    const issued = await service.issueEmailOwnershipCode({
      flowId: "a94e6f72-ac85-4dbf-988d-b0d0e40e5a0f",
      flowExpiresAt: new Date("2026-08-28T12:10:00.000Z"),
      userId: "094872b4-cec0-417d-84a6-9b6bdf9c02f6",
      schoolId: "24f6babb-d5eb-4e93-b2d5-c257d31a14e1",
      purpose: AuthenticationChallengePurpose.EMAIL_CHANGE_NEW,
      target: "new@example.test",
    });

    expect(issued.secret).toBe("00123456");
    expect(persisted?.secretKeyVersion).toBe("v1");
    expect(persisted?.secretDigest).toHaveLength(32);
    expect(persisted?.expiresAt).toEqual(
      new Date("2026-08-28T12:10:00.000Z"),
    );
  });

  it("collapses malformed and rejected proofs into one safe error", async () => {
    const repository: AuthenticationChallengeRepository = {
      replace: vi.fn(),
      consume: vi.fn().mockResolvedValue({ status: "REJECTED" }),
    };
    const service = new AuthenticationChallengeService({
      repository,
      keyRing,
      generateId: vi.fn(),
      generateToken: vi.fn(),
      generateCode: vi.fn(),
      now: () => new Date(),
    });
    const validInput = {
      id: "638ad275-45f7-4b02-a1c6-8a137cc27a17",
      flowId: "a94e6f72-ac85-4dbf-988d-b0d0e40e5a0f",
      flowToken: "A".repeat(43),
      schoolId: "24f6babb-d5eb-4e93-b2d5-c257d31a14e1",
      secret: `${"B".repeat(42)}A`,
      purpose: AuthenticationChallengePurpose.PASSWORD_RECOVERY,
      target: "owner@example.test",
    };

    await expect(
      service.consumeToken({ ...validInput, secret: "malformed" }),
    ).rejects.toBeInstanceOf(InvalidAuthenticationChallengeError);
    await expect(service.consumeToken(validInput)).rejects.toBeInstanceOf(
      InvalidAuthenticationChallengeError,
    );
  });
});
