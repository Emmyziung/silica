import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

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
        return { userId: "platform-user-id" };
      }),
    };
    const now = new Date("2026-08-28T12:00:00.000Z");
    const service = new PlatformAdminBootstrapService({
      repository,
      acceptPassword: vi.fn(async (password) => String(password)),
      hashAcceptedPassword: vi.fn(async () => "argon2id-password-hash"),
      generateToken: () => "one-time-bootstrap-token",
      now: () => now,
    });

    const result = await service.createFirst({
      email: "  ADMIN@Example.COM ",
      password: "a sufficiently long password",
    });

    expect(persisted).toMatchObject({
      email: "admin@example.com",
      passwordHash: "argon2id-password-hash",
      createdAt: now,
      expiresAt: new Date("2026-08-28T12:15:00.000Z"),
    });
    expect(persisted?.bootstrapTokenDigest).toEqual(
      createHash("sha256").update(result.bootstrapToken).digest(),
    );
    expect(Buffer.from(persisted?.bootstrapTokenDigest ?? []).toString()).not.toContain(
      result.bootstrapToken,
    );
    expect(result).toEqual({
      userId: "platform-user-id",
      bootstrapToken: "one-time-bootstrap-token",
      expiresAt: new Date("2026-08-28T12:15:00.000Z"),
    });
  });
});
