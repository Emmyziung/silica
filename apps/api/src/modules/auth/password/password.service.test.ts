import { hash } from "@node-rs/argon2";
import { describe, expect, it, vi } from "vitest";

import type { CompromisedPasswordChecker } from "./compromised-password.service.js";
import {
  assertPasswordIsAcceptable,
  CompromisedPasswordError,
  hashPassword,
  passwordHashNeedsUpgrade,
  verifyPassword,
  verifyPasswordAndUpgrade,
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

  it("uses a unique library-generated salt for every password hash", async () => {
    const password = "a secure repeated integration passphrase";
    const [first, second] = await Promise.all([
      hashPassword(password),
      hashPassword(password),
    ]);

    expect(first).not.toBe(second);
    await expect(verifyPassword(first, password)).resolves.toBe(true);
    await expect(verifyPassword(second, password)).resolves.toBe(true);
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
    expect(
      passwordHashNeedsUpgrade(
        "$argon2id$v=19$m=19457,t=3,p=1$c2FsdA$YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXowMTIzNDU",
      ),
    ).toBe(false);
  });

  it("rehashes an outdated password only after successful verification", async () => {
    const password = "a password requiring a safe hash upgrade";
    const outdatedHash = await hash(password, {
      algorithm: 2,
      version: 1,
      memoryCost: 8_192,
      timeCost: 1,
      parallelism: 1,
      outputLen: 32,
    });

    const upgraded = await verifyPasswordAndUpgrade(outdatedHash, password);
    const rejected = await verifyPasswordAndUpgrade(
      outdatedHash,
      "an incorrect password candidate",
    );

    expect(upgraded.verified).toBe(true);
    expect(upgraded.replacementHash).toMatch(
      /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/u,
    );
    await expect(
      verifyPassword(upgraded.replacementHash ?? "", password),
    ).resolves.toBe(true);
    expect(rejected).toEqual({ replacementHash: null, verified: false });
  });
});
