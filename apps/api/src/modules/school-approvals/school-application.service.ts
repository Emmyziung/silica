import type { Prisma } from "../../generated/prisma/client.js";
import type { SchoolStatus } from "../../generated/prisma/enums.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { digestOpaqueToken } from "../../shared/crypto/opaque-token.js";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../shared/errors/http-errors.js";
import { accountSessionRepository } from "../auth/credentials/account-session.repository.js";
import { assertRecentAuthentication } from "../auth/mfa/mfa-completion.js";
import type { AuthenticatedRequestContext } from "../auth/sessions/session.types.js";
import { queueSchoolApproval, queueSchoolRejection, queueSchoolReopeningDecision, type ApplicationRecipient } from "./school-application-email.js";

type LockedSchool = { schoolId: string; name: string; slug: string; status: SchoolStatus; administratorId: string | null };

export function assertPlatformAdministrator(context: AuthenticatedRequestContext) {
  if (context.role !== "PLATFORM_ADMIN" || context.schoolId !== null) throw new ForbiddenError();
}

export function withRecentPlatformPasskey<T>(context: AuthenticatedRequestContext,
  operation: (transaction: Prisma.TransactionClient, actor: AuthenticatedRequestContext, now: Date) => Promise<T>) {
  assertPlatformAdministrator(context);
  return accountSessionRepository.withActiveAccount(context, async ({ context: actor, checkedAt }, transaction) => {
    assertRecentAuthentication(actor, checkedAt);
    const passkeys = await transaction.passkeyCredential.count({ where: { userId: actor.userId, schoolId: null } });
    if (actor.mfaMethod !== "PASSKEY" || passkeys < 2) {
      throw new ForbiddenError({ message: "Verify your password and a passkey to continue." });
    }
    return operation(transaction, actor, checkedAt);
  });
}

async function lockSchool(transaction: Prisma.TransactionClient, schoolId: string) {
  const [school] = await transaction.$queryRaw<LockedSchool[]>`
    SELECT id AS "schoolId", name, slug, status, initial_administrator_id AS "administratorId"
    FROM public.schools WHERE id = ${schoolId}::uuid FOR UPDATE
  `;
  return school;
}

async function recipient(transaction: Prisma.TransactionClient, school: LockedSchool): Promise<ApplicationRecipient | null> {
  if (!school.administratorId) return null;
  const [administrator] = await transaction.$queryRaw<{ email: string }[]>`
    SELECT email FROM public.users WHERE id = ${school.administratorId}::uuid AND school_id = ${school.schoolId}::uuid
      AND role = 'SCHOOL_ADMIN' AND status = 'PENDING_VERIFICATION' AND email_verified_at IS NOT NULL FOR UPDATE
  `;
  return administrator ? { ...school, administratorId: school.administratorId, email: administrator.email } : null;
}

function currentRejection(transaction: Prisma.TransactionClient, schoolId: string) {
  return transaction.schoolApplicationRejection.findFirst({ where: { schoolId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
}

function auditTransition(transaction: Prisma.TransactionClient, school: ApplicationRecipient, actor: AuthenticatedRequestContext,
  eventType: string, now: Date, entityId: string) {
  return transaction.securityEvent.create({ data: { schoolId: school.schoolId, actorUserId: actor.userId, sessionId: actor.sessionId,
    subjectUserId: school.administratorId, metadata: { rejectionId: entityId }, eventType, outcome: "SUCCESS", createdAt: now } });
}

async function verifiableApplication(transaction: Prisma.TransactionClient, schoolId: string, status: SchoolStatus) {
  const school = await lockSchool(transaction, schoolId);
  if (!school) throw new NotFoundError();
  if (school.status !== status) throw new ConflictError({ message: "The school’s review status changed. Refresh the application." });
  const administrator = await recipient(transaction, school);
  if (!administrator) throw new ConflictError({ message: "The initial administrator’s verified application is unavailable." });
  return administrator;
}

export function rejectSchool(context: AuthenticatedRequestContext, schoolId: string, reason: string) {
  return withRecentPlatformPasskey(context, async (transaction, actor, now) => {
    const administrator = await verifiableApplication(transaction, schoolId, "PENDING_PLATFORM_APPROVAL");
    const rejection = await transaction.schoolApplicationRejection.create({ data: { schoolId, reason, createdAt: now } });
    await transaction.school.update({ where: { id: schoolId }, data: { status: "REJECTED" } });
    await auditTransition(transaction, administrator, actor, "school.rejected", now, rejection.id);
    await queueSchoolRejection(transaction, administrator, rejection, now);
    return { schoolId, status: "REJECTED" as const };
  });
}

export function requestSchoolReopening(token: string, note: string) {
  return managementDatabase.$transaction(async (transaction) => {
    const tokenDigest = Uint8Array.from(digestOpaqueToken(token));
    const rejection = await transaction.schoolApplicationRejection.findUnique({ where: { tokenDigest } });
    const school = rejection ? await lockSchool(transaction, rejection.schoolId) : null;
    const now = new Date();
    if (!rejection || !school || school.status !== "REJECTED" || !school.administratorId) {
      throw new BadRequestError({ message: "This review link is invalid or has expired." });
    }
    const updated = await transaction.schoolApplicationRejection.updateMany({ where: {
      id: rejection.id, schoolId: school.schoolId, tokenDigest, tokenExpiresAt: { gt: now }, requestedAt: null, resolvedAt: null,
    }, data: { requestedAt: now, requestNote: note, tokenDigest: null, tokenExpiresAt: null } });
    if (updated.count !== 1) throw new BadRequestError({ message: "This review link is invalid or has expired." });
    await transaction.securityEvent.create({ data: { schoolId: school.schoolId, subjectUserId: school.administratorId,
      metadata: { rejectionId: rejection.id }, eventType: "school.reopening_requested", outcome: "SUCCESS", createdAt: now } });
    return { status: "REQUESTED" as const };
  });
}

export function decideSchoolReopening(context: AuthenticatedRequestContext, schoolId: string, requestId: string, reopen: boolean) {
  return withRecentPlatformPasskey(context, async (transaction, actor, now) => {
    const administrator = await verifiableApplication(transaction, schoolId, "REJECTED");
    const rejection = await currentRejection(transaction, schoolId);
    if (!rejection || rejection.id !== requestId || !rejection.requestedAt || rejection.resolvedAt) {
      throw new ConflictError({ message: "The reopening request changed. Refresh the application." });
    }
    await transaction.schoolApplicationRejection.update({ where: { id: requestId }, data: { resolvedAt: now } });
    const status = reopen ? "PENDING_PLATFORM_APPROVAL" : "REJECTED";
    if (reopen) await transaction.school.update({ where: { id: schoolId }, data: { status } });
    await auditTransition(transaction, administrator, actor, reopen ? "school.reopened" : "school.reopening_closed", now, requestId);
    await queueSchoolReopeningDecision(transaction, administrator, reopen);
    return { schoolId, status };
  });
}

export function resendSchoolDecision(schoolSlug: string, email: string) {
  return managementDatabase.$transaction(async (transaction) => {
    const match = await transaction.school.findUnique({ where: { slug: schoolSlug }, select: { id: true } });
    if (!match) return;
    const school = await lockSchool(transaction, match.id);
    if (!school || (school.status !== "ACTIVE" && school.status !== "REJECTED")) return;
    const administrator = await recipient(transaction, school);
    if (!administrator || administrator.email.trim().toLowerCase() !== email) return;
    const now = new Date();
    const recent = await transaction.emailOutboxMessage.findFirst({ where: { schoolId: school.schoolId,
      userId: administrator.administratorId, kind: { in: ["SCHOOL_APPLICATION_APPROVED", "SCHOOL_APPLICATION_REJECTED"] },
      createdAt: { gt: new Date(now.getTime() - 60_000) } }, select: { id: true } });
    if (recent) return;
    if (school.status === "ACTIVE") await queueSchoolApproval(transaction, administrator);
    else {
      const rejection = await currentRejection(transaction, school.schoolId);
      if (!rejection) return;
      await queueSchoolRejection(transaction, administrator, rejection, now);
    }
    await transaction.securityEvent.create({ data: { schoolId: school.schoolId, subjectUserId: administrator.administratorId,
      eventType: "school.decision_email_resent", outcome: "SUCCESS", createdAt: now } });
  });
}

export function reactivateSchool(context: AuthenticatedRequestContext, schoolId: string) {
  return withRecentPlatformPasskey(context, async (transaction, actor, now) => {
    const school = await lockSchool(transaction, schoolId);
    if (!school) throw new NotFoundError();
    if (school.status !== "SUSPENDED") throw new ConflictError({ message: "Only a suspended school can be reactivated." });
    await transaction.school.update({ where: { id: schoolId }, data: { status: "ACTIVE" } });
    await transaction.securityEvent.create({ data: { schoolId, actorUserId: actor.userId, sessionId: actor.sessionId,
      eventType: "school.reactivated", outcome: "SUCCESS", createdAt: now } });
    return { schoolId, status: "ACTIVE" as const };
  });
}
