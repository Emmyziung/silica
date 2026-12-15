import type { Request } from "express";

import type { VersionedHmacKeyRing } from "../../../shared/crypto/versioned-hmac.js";
import { canonicalIpAddress } from "../../../shared/http/ip-address.js";
import { digestRequestIdentity, rateLimitKeyRing } from "../rate-limits/rate-limit-key.js";
import type { SessionTransactionRunner } from "../sessions/session.repository.js";
import { runSessionTransaction } from "../sessions/session.repository.scope.js";

const auditEvents = {
  tenant_unresolved: "tenant.context_rejected",
  tenant_unavailable: "tenant.context_rejected",
  tenant_session_rejected: "tenant.context_rejected",
  tenant_resource_unavailable: "tenant.context_rejected",
  authorization_denied: "authorization.denied",
  postmark_authentication_rejected: "email.webhook_rejected",
  postmark_payload_rejected: "email.webhook_rejected",
  paystack_signature_rejected: "billing.webhook_rejected",
} as const;

const AUDIT_WINDOW_MS = 60_000;
export type BoundaryDenialReason = keyof typeof auditEvents;

interface BoundaryDenial {
  reason: BoundaryDenialReason;
  schoolId: string | null;
  address: string | undefined;
  actorUserId?: string;
}

export class BoundaryAuditService {
  constructor(private readonly dependencies: {
    runTransaction: SessionTransactionRunner;
    keyRing: VersionedHmacKeyRing;
    now: () => Date;
  } = { runTransaction: runSessionTransaction, keyRing: rateLimitKeyRing, now: () => new Date() }) {}

  async record(input: BoundaryDenial): Promise<void> {
    const { reason, schoolId, actorUserId } = input;
    const address = canonicalIpAddress(input.address) ?? "unknown";
    const policy = `audit.${reason}`;
    const keyDigest = digestRequestIdentity(this.dependencies.keyRing, policy, schoolId, JSON.stringify([address, actorUserId ?? null]));
    const ipDigest = digestRequestIdentity(this.dependencies.keyRing, "audit.ip", null, address);
    const createdAt = this.dependencies.now();
    const windowStart = new Date(Math.floor(createdAt.getTime() / AUDIT_WINDOW_MS) * AUDIT_WINDOW_MS);

    await this.dependencies.runTransaction(schoolId, async (transaction) => {
      const inserted = await transaction.$executeRaw`
        INSERT INTO public.rate_limit_buckets (school_id, policy, key_digest, window_started_at, attempt_count, updated_at)
        VALUES (${schoolId}::uuid, ${policy}, ${keyDigest}, ${windowStart}, 1, ${createdAt})
        ON CONFLICT (policy, key_digest, window_started_at) DO NOTHING
      `;
      if (inserted === 0) return;

      await transaction.securityEvent.create({ data: {
        schoolId, actorUserId: actorUserId ?? null, eventType: auditEvents[reason], outcome: "FAILURE",
        ipDigest: Uint8Array.from(ipDigest), metadata: { reason }, createdAt,
      } });
    });
  }
}

export type BoundaryAuditor = Pick<BoundaryAuditService, "record">;
export const boundaryAuditService = new BoundaryAuditService();

export async function auditBoundaryDenial(
  auditor: BoundaryAuditor | undefined,
  request: Request,
  reason: BoundaryDenialReason,
  schoolId: string | null = null,
  actorUserId?: string,
): Promise<void> {
  if (!auditor) return;

  try {
    await auditor.record({
      reason, schoolId, address: request.ip ?? request.socket.remoteAddress,
      ...(actorUserId ? { actorUserId } : {}),
    });
  } catch {
    request.log?.warn({ reason }, "Security audit write failed");
  }
}
