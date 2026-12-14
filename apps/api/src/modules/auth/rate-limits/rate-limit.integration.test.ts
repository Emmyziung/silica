import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { managementDatabase } from "../../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { VersionedHmacKeyRing } from "../../../shared/crypto/versioned-hmac.js";
import { createActiveTenantUser, inRolledBackTransaction } from "../sessions/session.integration.helpers.js";
import { digestRequestIdentity } from "./rate-limit-key.js";
import { authRatePolicies } from "./rate-limit.policies.js";
import { RateLimitRepository } from "./rate-limit.repository.js";
import { RateLimitService } from "./rate-limit.service.js";

const keyRing = new VersionedHmacKeyRing(`v1=${Buffer.alloc(32, 107).toString("base64url")}`);

afterAll(disconnectDatabase);

describe("PostgreSQL authentication rate limits", () => {
  it("enforces scoped account quotas and bounded escalation without looking up an identity", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const first = await createActiveTenantUser(transaction, "RateFirst");
      const second = await createActiveTenantUser(transaction, "RateSecond");
      let observedAt = new Date("2026-11-28T12:01:00.000Z");
      const service = new RateLimitService({
        repository: new RateLimitRepository((_schoolId, operation) => operation(transaction)),
        keyRing, now: () => observedAt,
      });
      const identifier = `unknown-${randomUUID()}@example.test`;
      const login = (schoolId: string | null, address = "192.0.2.100") => service.check({
        operation: "LOGIN", address, account: { schoolId, identifier },
      });

      for (const delayMs of [0, 0, 250, 500, 1_000]) {
        await expect(login(first.school.id)).resolves.toEqual({ delayMs });
      }
      await expect(login(first.school.id)).resolves.toEqual({ retryAfterSeconds: 840 });
      await expect(login(first.school.id, "192.0.2.101")).resolves.toEqual({ retryAfterSeconds: 840 });
      await expect(login(second.school.id)).resolves.toEqual({ delayMs: 0 });
      await expect(login(null)).resolves.toEqual({ delayMs: 0 });
      const policy = authRatePolicies.loginAccount.name;
      const digests = [first.school.id, second.school.id, null].map((schoolId) =>
        Uint8Array.from(digestRequestIdentity(keyRing, policy, schoolId, identifier)));
      const buckets = await transaction.rateLimitBucket.findMany({ where: { policy, keyDigest: { in: digests } } });
      expect(buckets).toHaveLength(3);
      expect(new Set(buckets.map(({ keyDigest }) => Buffer.from(keyDigest).toString("hex"))).size).toBe(3);
      expect(buckets.find(({ schoolId }) => schoolId === first.school.id)).toMatchObject({
        attemptCount: 6, blockedUntil: new Date("2026-11-28T12:15:00.000Z"),
      });
      await expect(transaction.securityEvent.findMany({ where: { schoolId: first.school.id, eventType: "authentication.rate_limited" } }))
        .resolves.toEqual([expect.objectContaining({
          metadata: { policy: authRatePolicies.loginAccount.name }, outcome: "FAILURE",
          ipDigest: expect.any(Uint8Array),
        })]);
      observedAt = new Date("2026-11-28T12:15:00.000Z");
      await expect(login(first.school.id)).resolves.toEqual({ delayMs: 0 });

      const loginFromOneIp = () => service.check({ operation: "LOGIN", address: "2001:db8::100" });
      for (let index = 0; index < 30; index++) await expect(loginFromOneIp()).resolves.toEqual({ delayMs: 0 });
      await expect(loginFromOneIp()).resolves.toEqual({ retryAfterSeconds: 900 });

      const recover = () => service.check({
        operation: "RECOVERY_REQUEST", address: "192.0.2.100", account: { schoolId: first.school.id, identifier },
      });
      for (const delayMs of [0, 250, 500]) await expect(recover()).resolves.toEqual({ delayMs });
      await expect(recover()).resolves.toEqual({ retryAfterSeconds: 2_700 });
    });
  });

  it("combines the hourly and daily registration quotas using UTC windows", async () => {
    await inRolledBackTransaction(async (transaction) => {
      let observedAt = new Date("2026-11-28T00:00:00.000Z");
      const service = new RateLimitService({
        repository: new RateLimitRepository((_schoolId, operation) => operation(transaction)),
        keyRing, now: () => observedAt,
      });
      const registration = (address = "::ffff:192.0.2.115") => service.check({ operation: "REGISTRATION", address });

      for (const hour of [0, 1, 2]) {
        observedAt = new Date(Date.UTC(2026, 10, 28, hour));
        for (let index = 0; index < 3; index++) await expect(registration()).resolves.toEqual({ delayMs: 0 });
        await expect(registration("192.0.2.115")).resolves.toEqual({ retryAfterSeconds: 3_600 });
      }
      observedAt = new Date("2026-11-28T03:00:00.000Z");
      await expect(registration()).resolves.toEqual({ delayMs: 0 });
      await expect(registration()).resolves.toEqual({ retryAfterSeconds: 75_600 });
      observedAt = new Date("2026-11-29T00:00:00.000Z");
      await expect(registration()).resolves.toEqual({ delayMs: 0 });
    });
  });

  it("updates tenant buckets with the restricted runtime and hides them from other schools", async () => {
    const seed = randomUUID();
    const schools = await managementDatabase.school.createManyAndReturn({
      data: ["a", "b"].map((prefix) => ({ name: `Rate scope ${prefix}`, slug: `${prefix}-${seed}`, timezone: "Africa/Lagos" })),
    });
    const [first, second] = schools;
    if (!first || !second) throw new Error("Expected two schools for the rate-limit scope test.");
    const keyDigest = randomBytes(32);
    const windowStart = new Date("2026-11-28T12:00:00.000Z");
    const charge = {
      schoolId: first.id, observedAt: windowStart, ipDigest: randomBytes(32),
      buckets: [{ policy: authRatePolicies.loginAccount, keyDigest, windowStart, windowEnd: new Date("2026-11-28T12:15:00.000Z") }],
    };

    try {
      const repository = new RateLimitRepository();
      await expect(repository.charge(charge)).resolves.toEqual({ delayMs: 0 });
      await expect(repository.charge(charge)).resolves.toEqual({ delayMs: 0 });
      const findBucket = (schoolId: string) => withTenantTransaction(schoolId, (transaction) =>
        transaction.rateLimitBucket.findFirst({ where: { keyDigest: Uint8Array.from(keyDigest) } }),
      );
      await expect(findBucket(first.id)).resolves.toMatchObject({ attemptCount: 2, schoolId: first.id });
      await expect(findBucket(second.id)).resolves.toBeNull();
    } finally {
      await managementDatabase.school.deleteMany({ where: { id: { in: schools.map((school) => school.id) } } });
    }
  });

  it("admits exactly twenty recovery requests from one address under concurrent load", async () => {
    const observedAt = new Date("2026-11-28T12:00:01.000Z");
    const address = `2001:db8:${randomBytes(2).toString("hex")}:${randomBytes(2).toString("hex")}::1`;
    const service = new RateLimitService({ repository: new RateLimitRepository(), keyRing, now: () => observedAt });
    const capture = keyRing.digestWithActiveKey(Buffer.from(JSON.stringify([
      "silica-auth-rate-limit-v1", authRatePolicies.recoveryIp.name, null, new URL(`http://[${address}]/`).hostname.slice(1, -1),
    ]))).digest;

    try {
      const results = await Promise.all(Array.from({ length: 24 }, (_, index) => service.check({
        operation: index % 2 ? "RECOVERY_REQUEST" : "RECOVERY_PROOF", address,
      })));
      expect(results.filter((decision) => "delayMs" in decision)).toHaveLength(20);
      expect(results.filter((decision) => "retryAfterSeconds" in decision)).toHaveLength(4);
      await expect(managementDatabase.rateLimitBucket.findFirstOrThrow({ where: { keyDigest: Uint8Array.from(capture) } }))
        .resolves.toMatchObject({ attemptCount: 21, blockedUntil: new Date("2026-11-28T13:00:00.000Z") });
    } finally {
      await managementDatabase.rateLimitBucket.deleteMany({ where: { keyDigest: Uint8Array.from(capture) } });
    }
  });
});
