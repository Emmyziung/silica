import { describe, expect, it, vi } from "vitest";

import { digestOpaqueToken } from "../../shared/crypto/opaque-token.js";

import type {
  PersistPlatformAdminBootstrapInput,
  PlatformAdminBootstrapRepository,
} from "./platform-admin-bootstrap.repository.js";
import { PlatformAdminBootstrapService } from "./platform-admin-bootstrap.service.js";

describe("platform administrator bootstrap service", () => {
  it("normalizes the email and persists only a digest of the one-time token", async () => {
    let persisted: PersistPlatformAdminBootstrapInput | undefined;
    const repository: PlatformAdminBootstrapRepository = {
      createFirst: vi.fn(async (input) => {
        persisted = input;
        return { userId: input.userId };
      }),
    };
    const now = new Date("2026-08-28T12:00:00.000Z");
    const service = new PlatformAdminBootstrapService({
      repository,
      acceptPassword: vi.fn(async (password) => String(password)),
      hashAcceptedPassword: vi.fn(async () => "argon2id-password-hash"),
      generateUserId: () => "094872b4-cec0-417d-84a6-9b6bdf9c02f6",
      generateFlowId: () => "a94e6f72-ac85-4dbf-988d-b0d0e40e5a0f",
      generateChallengeId: () => "638ad275-45f7-4b02-a1c6-8a137cc27a17",
      generateFlowToken: () => "A".repeat(43),
      generateChallengeToken: () => `${"B".repeat(42)}A`,
      now: () => now,
    });

    const result = await service.createFirst({
      email: "  ADMIN@Example.COM ",
      password: "a sufficiently long password",
    });

    expect(persisted).toMatchObject({
      email: "admin@example.com",
      passwordHash: "argon2id-password-hash",
      userId: "094872b4-cec0-417d-84a6-9b6bdf9c02f6",
      flowId: "a94e6f72-ac85-4dbf-988d-b0d0e40e5a0f",
      challengeId: "638ad275-45f7-4b02-a1c6-8a137cc27a17",
      createdAt: now,
      expiresAt: new Date("2026-08-28T12:15:00.000Z"),
    });
    expect(persisted?.flowTokenDigest).toEqual(
      digestOpaqueToken("A".repeat(43)),
    );
    expect(persisted?.challengeSecretDigest).toHaveLength(32);
    expect(Buffer.from(persisted?.challengeSecretDigest ?? []).toString()).not.toContain(
      `${"B".repeat(42)}A`,
    );
    expect(result).toEqual({
      userId: "094872b4-cec0-417d-84a6-9b6bdf9c02f6",
      bootstrapToken: [
        "a94e6f72-ac85-4dbf-988d-b0d0e40e5a0f",
        "A".repeat(43),
        "638ad275-45f7-4b02-a1c6-8a137cc27a17",
        `${"B".repeat(42)}A`,
      ].join("."),
      expiresAt: new Date("2026-08-28T12:15:00.000Z"),
    });
  });
});
