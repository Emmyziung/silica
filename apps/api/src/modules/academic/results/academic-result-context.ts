import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError, ForbiddenError } from "../../../shared/errors/http-errors.js";
import type { academicActor } from "../academic-context.js";
import { lockAcademicAccount, requireAcademicRecord, writeAcademicRecord } from "../academic-transaction.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import { AcademicResultLifecycleRepository } from "./academic-result-lifecycle.repository.js";
import { resultClock } from "./academic-result-policy.js";
import { AcademicResultRepository } from "./academic-result.repository.js";

export type ResultActor = ReturnType<typeof academicActor>;

export interface ResultTarget {
  termId: string;
  offeringId: string;
  enrollmentId: string;
}

async function loadResultMutation(db: TenantTransaction, actor: ResultActor, { termId, offeringId, enrollmentId }: ResultTarget) {
  const periods = new AcademicPeriodRepository(db, actor.schoolId);
  const term = requireAcademicRecord(await periods.lockTerm(termId));
  const repository = new AcademicResultRepository(db, actor.schoolId, termId);
  const offering = requireAcademicRecord(await repository.offering(offeringId));
  const enrollment = requireAcademicRecord(await repository.enrollment(offering.classId, enrollmentId));
  const account = await lockAcademicAccount(db, actor.schoolId, actor.userId);
  if (!account || account.status !== "ACTIVE" || account.role !== actor.role) throw new ForbiddenError();
  const lifecycle = new AcademicResultLifecycleRepository(db, actor.schoolId, termId);
  const current = await repository.result(offering.id, enrollment.id);
  const correction = await lifecycle.correction(offering.id, enrollment.id);
  const scope = {
    published: Boolean(current?.publications.length),
    correctionOpen: correction !== null,
    enrollmentEnded: enrollment.endedAt !== null,
  };
  return { db, periods, term, repository, offering, enrollment, lifecycle, current, correction, scope,
    now: await resultClock(db) };
}

type ResultMutation = Awaited<ReturnType<typeof loadResultMutation>>;

export function withResultMutation<T>(actor: ResultActor, target: ResultTarget, operation: (context: ResultMutation) => Promise<T>, allowExcluded = false) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    const context = await loadResultMutation(db, actor, target);
    if (!allowExcluded && context.offering.optional && await db.academicOfferingExclusion.findUnique({
      where: { schoolId_offeringId_enrollmentId: { schoolId: actor.schoolId, offeringId: target.offeringId, enrollmentId: target.enrollmentId } },
      select: { enrollmentId: true },
    })) {
      if (actor.role !== "SCHOOL_ADMIN" && !await context.repository.subjectAssignment(actor.userId, target.offeringId) &&
        !await context.repository.classAssignment(actor.userId, context.offering.classId)) {
        throw new ForbiddenError({ message: "You are not assigned to this offering or class." });
      }
      throw new ConflictError({ message: "Add this student back to the optional subject before recording a result." });
    }
    return operation(context);
  });
}

export async function requireSubjectTeacher(actor: ResultActor, { repository, offering }: ResultMutation) {
  if (!await repository.subjectAssignment(actor.userId, offering.id)) {
    throw new ForbiddenError({ message: "Only the currently assigned subject teacher can enter or submit scores." });
  }
}
