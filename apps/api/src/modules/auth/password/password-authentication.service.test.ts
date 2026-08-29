import { describe, expect, it, vi } from "vitest";

import type { PasswordAuthenticationRepository } from "./password-authentication.repository.js";
import { PasswordAuthenticationService } from "./password-authentication.service.js";

describe("password authentication service", () => {
  it("performs dummy verification for a nonexistent account without writing", async () => {
    const repository: PasswordAuthenticationRepository = {
      upgradeHashIfCurrent: vi.fn(),
    };
    const verifyAndUpgrade = vi.fn().mockResolvedValue({
      replacementHash: null,
      verified: false,
    });
    const service = new PasswordAuthenticationService({
      repository,
      verifyAndUpgrade,
    });

    await expect(service.verify(null, "candidate password")).resolves.toBe(
      false,
    );
    expect(verifyAndUpgrade).toHaveBeenCalledWith(null, "candidate password");
    expect(repository.upgradeHashIfCurrent).not.toHaveBeenCalled();
  });

  it("conditionally persists a replacement hash after valid verification", async () => {
    const repository: PasswordAuthenticationRepository = {
      upgradeHashIfCurrent: vi.fn().mockResolvedValue(true),
    };
    const service = new PasswordAuthenticationService({
      repository,
      verifyAndUpgrade: vi.fn().mockResolvedValue({
        replacementHash: "new-argon2id-hash",
        verified: true,
      }),
    });
    const credential = {
      userId: "094872b4-cec0-417d-84a6-9b6bdf9c02f6",
      schoolId: "24f6babb-d5eb-4e93-b2d5-c257d31a14e1",
      passwordHash: "old-argon2id-hash",
    };

    await expect(
      service.verify(credential, "valid candidate"),
    ).resolves.toBe(true);
    expect(repository.upgradeHashIfCurrent).toHaveBeenCalledWith(
      {
        userId: credential.userId,
        schoolId: credential.schoolId,
        expectedHash: credential.passwordHash,
        replacementHash: "new-argon2id-hash",
      },
      undefined,
    );
  });

  it("fails closed when a concurrent password change prevents the rehash", async () => {
    const repository: PasswordAuthenticationRepository = {
      upgradeHashIfCurrent: vi.fn().mockResolvedValue(false),
    };
    const service = new PasswordAuthenticationService({
      repository,
      verifyAndUpgrade: vi.fn().mockResolvedValue({
        replacementHash: "new-argon2id-hash",
        verified: true,
      }),
    });

    await expect(
      service.verify(
        {
          userId: "094872b4-cec0-417d-84a6-9b6bdf9c02f6",
          schoolId: null,
          passwordHash: "old-argon2id-hash",
        },
        "valid candidate",
      ),
    ).resolves.toBe(false);
  });
});
