import { Prisma } from "../../../generated/prisma/client.js";
import { lockSchoolStatus } from "../../../infrastructure/database/school-auth-lock.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError, ForbiddenError } from "../../../shared/errors/http-errors.js";
import { accountSessionRepository } from "../../auth/credentials/account-session.repository.js";
import { assertRecentAuthentication } from "../../auth/mfa/mfa-completion.js";
import type { AuthenticatedRequestContext } from "../../auth/sessions/session.types.js";
import { auditAcademicAction, type AcademicAuditActor } from "../academic-audit.js";
import type { AcademicPage } from "../academic.schema.js";
import { lockAcademicAccount, requireAcademicRecord, writeAcademicRecord } from "../academic-transaction.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import { lockEditableTerm } from "../periods/academic-period.service.js";
import { AcademicCreditRepository } from "./academic-credit.repository.js";
import type { AcademicCreditGrantInput } from "./academic-credit.schema.js";

export async function recordAcademicCreditGrant(
  actor: AuthenticatedRequestContext, schoolId: string, termId: string | null, input: AcademicCreditGrantInput, requestId?: string,
) {
  if (actor.role !== "PLATFORM_ADMIN" || actor.schoolId !== null) throw new ForbiddenError();
  try {
    return await accountSessionRepository.withActiveAccount(actor, async ({ context, checkedAt }, db) => {
      assertRecentAuthentication(context, checkedAt);
      if (context.mfaMethod !== "PASSKEY") throw new ForbiddenError({ message: "Use a recent passkey verification to record a payment." });
      if (requireAcademicRecord(await lockSchoolStatus(db, schoolId)) !== "ACTIVE") {
        throw new ConflictError({ message: "Credit can only be recorded for an active school." });
      }
      await db.$queryRaw`SELECT set_config('app.current_tenant_id', ${schoolId}, true)`;
      if (termId) requireAcademicRecord(await db.academicTerm.findFirst({ where: { id: termId, schoolId }, select: { id: true } }));
      const repository = new AcademicCreditRepository(db, schoolId, termId);
      await repository.lockBudget();
      const existing = await repository.grant(input.paymentReference);
      if (existing) {
        if (existing.termId === termId && existing.quantity === input.quantity) return { grant: existing, created: false };
        throw new ConflictError({ message: "This payment reference is already recorded." });
      }
      const grant = await repository.recordGrant(input);
      await auditAcademicAction(db, { schoolId, userId: context.userId, sessionId: context.sessionId,
        ...(requestId ? { requestId } : {}) }, "academic.credit_granted", "CREDIT_GRANT", grant.id,
        { termId, before: null, after: { quantity: grant.quantity }, ...(input.reason ? { reason: input.reason } : {}) });
      return { grant, created: true };
    });
  } catch (error: unknown) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ConflictError({ message: "This payment reference is already recorded." });
    }
    throw error;
  }
}

export function academicCreditBalance(schoolId: string, termId: string | null = null) {
  return withTenantTransaction(schoolId, async (db) => {
    if (termId) requireAcademicRecord(await new AcademicPeriodRepository(db, schoolId).term(termId));
    return new AcademicCreditRepository(db, schoolId, termId).balance();
  });
}

export function listAcademicCreditActivations(schoolId: string, termId: string, page: AcademicPage) {
  return withTenantTransaction(schoolId, async (db) => {
    requireAcademicRecord(await new AcademicPeriodRepository(db, schoolId).term(termId));
    return new AcademicCreditRepository(db, schoolId, termId).listActivations(page);
  }, "RepeatableRead");
}

export function changeAcademicCreditActivation(actor: AcademicAuditActor, termId: string, studentId: string, activate: boolean) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    await lockEditableTerm(db, actor.schoolId, termId);
    const account = await lockAcademicAccount(db, actor.schoolId, actor.userId);
    if (account?.role !== "SCHOOL_ADMIN" || account.status !== "ACTIVE") throw new ForbiddenError();
    const credits = new AcademicCreditRepository(db, actor.schoolId, termId);
    await credits.lockBudget();
    const current = await credits.activation(studentId);

    if (activate) {
      requireAcademicRecord(await credits.activeEnrollment(studentId));
      if (current) return current;
      const { available } = await credits.balance();
      if (available <= 0) throw new ConflictError({ message: "The school has no available student credits." });
      const activation = await credits.activate(studentId);
      await auditAcademicAction(db, actor, "academic.credit_activated", "STUDENT", studentId,
        { termId, before: null, after: { activatedAt: activation.createdAt.toISOString() } });
      return activation;
    }

    if (!current) return null;
    if (current.usedAt) throw new ConflictError({ message: "This student's credit has already been used for score entry." });
    await credits.releaseUnused(studentId);
    await auditAcademicAction(db, actor, "academic.credit_released", "STUDENT", studentId,
      { termId, before: { activatedAt: current.createdAt.toISOString() }, after: null });
    return null;
  });
}
