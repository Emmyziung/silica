import { afterAll, describe, expect, it, vi } from "vitest";

import { env } from "../../../config/env.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { digestRequestIdentity } from "../../auth/rate-limits/rate-limit-key.js";
import { protectedRatePolicies } from "../../auth/rate-limits/rate-limit.policies.js";
import { RateLimitRepository } from "../../auth/rate-limits/rate-limit.repository.js";
import { RateLimitService, rateLimitService } from "../../auth/rate-limits/rate-limit.service.js";
import { VersionedHmacKeyRing } from "../../../shared/crypto/versioned-hmac.js";
import { createLifecycleFixture } from "./academic-result-workflow.fixture.js";

const keyRing = new VersionedHmacKeyRing(`v1=${Buffer.alloc(32, 123).toString("base64url")}`);

describe.skipIf(process.env.SILICA_DISPOSABLE_TEST_DB !== "1")("academic request budgets", () => {
  afterAll(disconnectDatabase);

  it("enforces atomic actor and school limits, resumes at the next window, and blocks writes when storage fails", async () => {
    expect(new URL(env.DATABASE_URL).pathname).toBe("/silica_result_entry_test");
    expect(new URL(env.MANAGEMENT_DATABASE_URL).pathname).toBe("/silica_result_entry_test");
    const firstSchool = await createLifecycleFixture();
    const secondSchool = await createLifecycleFixture();
    const { admin, teacher, school, first, late, teacherUserId } = firstSchool;
    const score = (value: number) => [{ componentKey: "exam", score: value }];
    const cutoff = new Date(Date.now() + 60 * 60_000).toISOString();
    for (const fixture of [firstSchool, secondSchool]) {
      await fixture.admin("put", fixture.entry + "/lifecycle").send({ teacherEntryClosesAt: cutoff }).expect(200);
    }

    let now = new Date("2030-06-01T12:00:23.000Z");
    const limiter = new RateLimitService({ repository: new RateLimitRepository(), keyRing, now: () => now });
    const [actorPolicy, schoolPolicy] = protectedRatePolicies.RESULT_WRITE;
    const seed = (policy: typeof actorPolicy, identity: string) => withTenantTransaction(school.id, (db) =>
      db.rateLimitBucket.create({ data: {
        schoolId: school.id, policy: policy.name, keyDigest: Uint8Array.from(digestRequestIdentity(keyRing, policy.name, school.id, identity)),
        windowStartedAt: new Date(Math.floor(now.getTime() / 60_000) * 60_000), attemptCount: policy.limit - 1,
      } }),
    );
    const check = vi.spyOn(rateLimitService, "checkProtected").mockImplementation((input) => limiter.checkProtected(input));
    try {
      await seed(actorPolicy, teacherUserId);
      await teacher("put", first.path).send({ revision: "invalid", scores: score(75) }).expect(400);
      await teacher("put", first.path, false).send({ revision: 0, scores: score(75) }).expect(403);
      const submissions = await Promise.all([
        teacher("put", first.path).send({ revision: 0, scores: score(75) }),
        teacher("put", first.path).send({ revision: 0, scores: score(75) }),
      ]);
      expect(submissions.map(({ status }) => status).sort()).toEqual([201, 429]);
      const denied = submissions.find(({ status }) => status === 429);
      expect(denied?.headers["retry-after"]).toBe("37");
      expect(denied?.body.error.code).toBe("RATE_LIMITED");

      now = new Date("2030-06-01T12:01:00.000Z");
      await seed(schoolPolicy, "all");
      await teacher("put", first.path).send({ revision: 1, scores: score(76) }).expect(200);
      await admin("put", late.path).send({ revision: 0, scores: score(75) }).expect(429).expect("retry-after", "60");
      await secondSchool.teacher("put", secondSchool.first.path).send({ revision: 0, scores: score(85) }).expect(201);
      const events = await withTenantTransaction(school.id, (db) => db.securityEvent.findMany({
        where: { schoolId: school.id, eventType: "sensitive_operation.rate_limited" }, select: { metadata: true },
      }));
      expect(events).toEqual(expect.arrayContaining([{ metadata: { policy: actorPolicy.name } }, { metadata: { policy: schoolPolicy.name } }]));
      expect(events).toHaveLength(2);

      check.mockRejectedValueOnce(new Error("fixture private limiter error"));
      const failed = await teacher("put", first.path).send({ revision: 2, scores: score(77) }).expect(503);
      expect(failed.body.error).toMatchObject({ code: "SERVICE_UNAVAILABLE", requestId: expect.any(String) });
      expect(failed.text).not.toContain("fixture private limiter error");
      expect((await teacher("get", first.path).expect(200)).body.data).toMatchObject({ scores: score(76), revision: 2 });
    } finally {
      check.mockRestore();
    }
  }, 40_000);
});
