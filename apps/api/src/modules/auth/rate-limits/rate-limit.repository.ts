import { runSessionTransaction } from "../sessions/session.repository.scope.js";
import type { SessionTransactionRunner } from "../sessions/session.repository.js";
import type { RateLimitPolicy } from "./rate-limit.policies.js";

export interface RateLimitBucketCharge {
  policy: RateLimitPolicy;
  keyDigest: Buffer;
  windowStart: Date;
  windowEnd: Date;
}

interface RateLimitCharge {
  schoolId: string | null;
  observedAt: Date;
  ipDigest: Buffer;
  buckets: readonly RateLimitBucketCharge[];
  protectedActorId?: string;
}

export type RateLimitDecision = { delayMs: number } | { retryAfterSeconds: number };

export class RateLimitRepository {
  constructor(private readonly runTransaction: SessionTransactionRunner = runSessionTransaction) {}

  async charge(input: RateLimitCharge): Promise<RateLimitDecision> {
    return this.runTransaction(input.schoolId, async (transaction) => {
      let delayMs = 0;
      for (const { policy, keyDigest, windowStart, windowEnd } of input.buckets) {
        const [bucket] = await transaction.$queryRaw<{ attemptCount: number }[]>`
          INSERT INTO public.rate_limit_buckets AS bucket
            (school_id, policy, key_digest, window_started_at, attempt_count, updated_at)
          VALUES (${input.schoolId}::uuid, ${policy.name}, ${keyDigest}, ${windowStart.toISOString()}::timestamptz,
            1, ${input.observedAt.toISOString()}::timestamptz)
          ON CONFLICT (policy, key_digest, window_started_at) DO UPDATE SET
            attempt_count = bucket.attempt_count + 1,
            blocked_until = CASE WHEN bucket.attempt_count >= ${policy.limit}
              THEN ${windowEnd.toISOString()}::timestamptz ELSE NULL END,
            updated_at = GREATEST(bucket.updated_at, EXCLUDED.updated_at)
          WHERE bucket.attempt_count <= ${policy.limit}
          RETURNING attempt_count AS "attemptCount"
        `;

        if (!bucket || bucket.attemptCount > policy.limit) {
          if (bucket) {
            await transaction.securityEvent.create({ data: {
              schoolId: input.schoolId,
              ipDigest: Uint8Array.from(input.ipDigest),
              actorUserId: input.protectedActorId ?? null,
              eventType: input.protectedActorId ? "sensitive_operation.rate_limited" : "authentication.rate_limited",
              outcome: "FAILURE",
              metadata: { policy: policy.name },
              createdAt: input.observedAt,
            } });
          }
          return { retryAfterSeconds: Math.max(1, Math.ceil((windowEnd.getTime() - input.observedAt.getTime()) / 1_000)) };
        }

        if (policy.delayFromAttempt !== undefined && bucket.attemptCount >= policy.delayFromAttempt) {
          delayMs = Math.max(delayMs, Math.min(1_000, 250 * 2 ** (bucket.attemptCount - policy.delayFromAttempt)));
        }
      }
      return { delayMs };
    });
  }
}

export const rateLimitRepository = new RateLimitRepository();
