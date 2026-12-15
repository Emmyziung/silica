import { env } from "../../config/env.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { digestOpaqueToken, generateOpaqueToken } from "../../shared/crypto/opaque-token.js";
import { emailOutboxService } from "../email/email-outbox.service.js";

export type ApplicationRecipient = { schoolId: string; name: string; slug: string; administratorId: string; email: string };

export function queueSchoolApproval(transaction: Prisma.TransactionClient, school: ApplicationRecipient) {
  const signInUrl = new URL("/staff/sign-in", env.TENANT_APP_ORIGIN_TEMPLATE.replace("{schoolSlug}", school.slug)).href;
  return emailOutboxService.enqueue({ schoolId: school.schoolId, userId: school.administratorId, recipientEmail: school.email,
    kind: "SCHOOL_APPLICATION_APPROVED", templateModel: { schoolName: school.name, signInUrl } }, transaction);
}

export async function queueSchoolRejection(transaction: Prisma.TransactionClient, school: ApplicationRecipient,
  rejection: { id: string; reason: string; requestedAt: Date | null }, now: Date) {
  let reopenUrl: string | null = null;
  if (!rejection.requestedAt) {
    const token = generateOpaqueToken();
    await transaction.schoolApplicationRejection.update({ where: { id: rejection.id }, data: {
      tokenDigest: Uint8Array.from(digestOpaqueToken(token)), tokenExpiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
    } });
    const link = new URL("/request-school-review", env.PUBLIC_APP_ORIGIN);
    link.hash = new URLSearchParams({ token }).toString();
    reopenUrl = link.href;
  }
  return emailOutboxService.enqueue({ schoolId: school.schoolId, userId: school.administratorId, recipientEmail: school.email,
    kind: "SCHOOL_APPLICATION_REJECTED", templateModel: { schoolName: school.name, reason: rejection.reason, reopenUrl } }, transaction);
}

export function queueSchoolReopeningDecision(transaction: Prisma.TransactionClient, school: ApplicationRecipient, reopened: boolean) {
  return emailOutboxService.enqueue({ schoolId: school.schoolId, userId: school.administratorId, recipientEmail: school.email,
    kind: "SCHOOL_REOPENING_DECISION", templateModel: { schoolName: school.name, reopened } }, transaction);
}
