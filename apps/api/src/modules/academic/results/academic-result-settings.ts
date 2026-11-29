import { withTenantTransaction, type TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError, ForbiddenError } from "../../../shared/errors/http-errors.js";
import { auditAcademicAction, type AcademicAuditActor } from "../academic-audit.js";
import { lockAcademicAccount, requireAcademicRecord, writeAcademicRecord } from "../academic-transaction.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import { resultClock } from "./academic-result-policy.js";

export async function classReviewRequired(db: TenantTransaction, schoolId: string) {
  const policy = await db.academicReviewPolicy.findUnique({ where: { schoolId }, select: { classReviewRequired: true } });
  return policy?.classReviewRequired ?? true;
}

export function readAcademicReviewPolicy(schoolId: string) {
  return withTenantTransaction(schoolId, async (db) => ({ classReviewRequired: await classReviewRequired(db, schoolId) }));
}

async function requireActiveSchoolAdmin(db: TenantTransaction, actor: AcademicAuditActor) {
  const account = await lockAcademicAccount(db, actor.schoolId, actor.userId);
  if (account?.role !== "SCHOOL_ADMIN" || account.status !== "ACTIVE") throw new ForbiddenError();
}

export function configureAcademicReviewPolicy(actor: AcademicAuditActor, required: boolean) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    await requireActiveSchoolAdmin(db, actor);
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('silica:academic-review:' || ${actor.schoolId}::uuid::text, 0))`;
    const previous = await classReviewRequired(db, actor.schoolId);
    if (previous !== required) {
      await db.academicReviewPolicy.upsert({
        where: { schoolId: actor.schoolId },
        create: { schoolId: actor.schoolId, classReviewRequired: required },
        update: { classReviewRequired: required },
      });
      await auditAcademicAction(db, actor, "academic.result_review_policy_changed", "SCHOOL", actor.schoolId, {
        before: { classReviewRequired: previous }, after: { classReviewRequired: required },
      });
    }
    return { classReviewRequired: required };
  });
}

export function readAcademicResultWindows(schoolId: string, termId: string) {
  return withTenantTransaction(schoolId, async (db) => {
    const { teacherEntryClosesAt, resultCorrectionsCloseAt } =
      requireAcademicRecord(await new AcademicPeriodRepository(db, schoolId).term(termId));
    return { teacherEntryClosesAt, resultCorrectionsCloseAt };
  });
}

export function configureAcademicResultCutoff(actor: AcademicAuditActor, termId: string, cutoff: Date) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    const periods = new AcademicPeriodRepository(db, actor.schoolId);
    const term = requireAcademicRecord(await periods.lockTerm(termId));
    await requireActiveSchoolAdmin(db, actor);
    const now = await resultClock(db);
    if (term.status === "CLOSED" || term.resultCorrectionsCloseAt ||
      (term.teacherEntryClosesAt && term.teacherEntryClosesAt <= now) || cutoff <= now) {
      throw new ConflictError({ message: "Set a future cutoff before the teacher entry window closes." });
    }
    if (term.teacherEntryClosesAt?.getTime() !== cutoff.getTime()) {
      await periods.updateTerm(termId, { teacherEntryClosesAt: cutoff });
      await auditAcademicAction(db, actor, "academic.result_cutoff_changed", "TERM", term.id, {
        before: { teacherEntryClosesAt: term.teacherEntryClosesAt?.toISOString() ?? null },
        after: { teacherEntryClosesAt: cutoff.toISOString() },
      });
    }
    return { teacherEntryClosesAt: cutoff, resultCorrectionsCloseAt: term.resultCorrectionsCloseAt };
  });
}
