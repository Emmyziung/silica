import type { Prisma } from "../../../generated/prisma/client.js";
import type { AuthenticationFlowPurpose, AuthenticationMfaMethod } from "../../../generated/prisma/enums.js";

interface MfaFailure {
  flow: { id: string; userId: string; schoolId: string | null; sessionId: string | null };
  purpose: AuthenticationFlowPurpose;
  method: AuthenticationMfaMethod | "FLOW_PROOF";
  rejectedAt: Date;
}

export async function recordMfaFailure(transaction: Prisma.TransactionClient, failure: MfaFailure): Promise<void> {
  const { flow, purpose, method, rejectedAt } = failure;
  const [counter] = await transaction.$queryRaw<{ attemptCount: number; maxAttempts: number }[]>`
    UPDATE public.authentication_flows
       SET attempt_count = attempt_count + 1
     WHERE id = ${flow.id}::uuid AND user_id = ${flow.userId}::uuid
       AND school_id IS NOT DISTINCT FROM ${flow.schoolId}::uuid
       AND consumed_at IS NULL AND attempt_count < max_attempts
    RETURNING attempt_count AS "attemptCount", max_attempts AS "maxAttempts"
  `;
  if (!counter) return;

  const event = {
    schoolId: flow.schoolId, subjectUserId: flow.userId, sessionId: flow.sessionId,
    outcome: "FAILURE" as const, createdAt: rejectedAt,
  };
  await transaction.securityEvent.create({ data: {
    ...event,
    eventType: purpose === "ACCOUNT_RECOVERY" ? "authentication.recovery_factor_rejected" : "authentication.mfa_rejected",
    metadata: { method, purpose },
  } });
  if (counter.attemptCount === counter.maxAttempts) {
    await transaction.securityEvent.create({ data: {
      ...event, eventType: "authentication.rate_limited", metadata: { policy: "auth.mfa.flow", purpose },
    } });
  }
}
