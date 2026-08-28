import { describe, expect, it, vi } from "vitest";

import type { CompromisedPasswordChecker } from "./compromised-password.service.js";
import {
  assertPasswordIsAcceptable,
  CompromisedPasswordError,
  hashPassword,
  passwordHashNeedsUpgrade,
  verifyPassword,
  verifyPasswordOrDummy,
} from "./password.service.js";

describe("password service", () => {
  it("hashes with the required Argon2id parameters and verifies safely", async () => {
    const password = "a secure integration passphrase";
    const passwordHash = await hashPassword(password);

    expect(passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/u);
    await expect(verifyPassword(passwordHash, password)).resolves.toBe(true);
    await expect(verifyPassword(passwordHash, "wrong password")).resolves.toBe(
      false,
    );
    expect(passwordHashNeedsUpgrade(passwordHash)).toBe(false);
  });

  it("performs dummy verification without authenticating a missing account", async () => {
    await expect(
      verifyPasswordOrDummy(null, "a secure integration passphrase"),
    ).resolves.toBe(false);
  });

  it("rejects compromised candidates before hashing", async () => {
    const checker: CompromisedPasswordChecker = {
      isCompromised: vi.fn().mockResolvedValue(true),
    };

    await expect(
      assertPasswordIsAcceptable("a compromised passphrase", checker),
    ).rejects.toBeInstanceOf(CompromisedPasswordError);
  });

  it("marks weaker or unknown password hashes for upgrade", () => {
    expect(
      passwordHashNeedsUpgrade(
        "$argon2id$v=19$m=8192,t=1,p=1$c2FsdA$aGFzaA",
      ),
    ).toBe(true);
    expect(passwordHashNeedsUpgrade("not-a-password-hash")).toBe(true);
  });
});
