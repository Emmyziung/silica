import { withTenantTransaction, type TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { BadRequestError, ConflictError, ForbiddenError } from "../../../shared/errors/http-errors.js";
import type { AuthenticatedRequestContext } from "../../auth/sessions/session.types.js";
import { auditAcademicAction, type AcademicAuditActor } from "../academic-audit.js";
import type { AcademicPage } from "../academic.schema.js";
import { lockAcademicAccount, requireAcademicRecord, writeAcademicRecord } from "../academic-transaction.js";
import { AcademicCreditRepository } from "../credits/academic-credit.repository.js";
import { academicScoresSchema } from "../grading/academic-grading.schema.js";
import { resolveAcademicGrading } from "../grading/academic-grading.service.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import { AcademicResultRepository } from "./academic-result.repository.js";
import type { AcademicResultWrite } from "./academic-result.schema.js";
import { academicResultView, calculateDraftValues, changedAcademicComponents } from "./academic-result-values.js";

type ResultActor = AcademicAuditActor & Pick<AuthenticatedRequestContext, "role">;

async function readableOffering(db: TenantTransaction, actor: ResultActor, termId: string, offeringId: string) {
  const repository = new AcademicResultRepository(db, actor.schoolId, termId);
  const offering = requireAcademicRecord(await repository.offering(offeringId));
  if (actor.role !== "SCHOOL_ADMIN" &&
    !await repository.subjectAssignment(actor.userId, offeringId) &&
    !await repository.classAssignment(actor.userId, offering.classId)) {
    throw new ForbiddenError({ message: "You are not assigned to this offering or class." });
  }
  return { repository, offering };
}

export function listAcademicResultOfferings(actor: ResultActor, termId: string, page: AcademicPage) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    requireAcademicRecord(await new AcademicPeriodRepository(db, actor.schoolId).term(termId));
    return new AcademicResultRepository(db, actor.schoolId, termId).listOfferings(page, actor.userId, actor.role === "SCHOOL_ADMIN");
  });
}

export function academicResultRoster(actor: ResultActor, termId: string, offeringId: string, page: AcademicPage) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const { repository, offering } = await readableOffering(db, actor, termId, offeringId);
    const { records, total } = await repository.roster(offeringId, offering.classId, page);
    return {
      total, records: records.map(({ id, student, results: [result] }) => {
        const { creditActivations, ...studentDetails } = student;
        return { enrollmentId: id, student: studentDetails, creditCovered: creditActivations.length > 0,
          result: result ? academicResultView(result) : null };
      }),
    };
  });
}

export function academicResultRules(actor: ResultActor, termId: string, offeringId: string) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const { offering } = await readableOffering(db, actor, termId, offeringId);
    return resolveAcademicGrading(db, actor.schoolId, termId, offering);
  });
}

export function getAcademicResult(actor: ResultActor, termId: string, offeringId: string, enrollmentId: string) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const { repository, offering } = await readableOffering(db, actor, termId, offeringId);
    requireAcademicRecord(await repository.enrollment(offering.classId, enrollmentId));
    return academicResultView(requireAcademicRecord(await repository.result(offeringId, enrollmentId)));
  });
}

export function saveAcademicResult(actor: ResultActor, termId: string, offeringId: string, enrollmentId: string, input: AcademicResultWrite) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    const term = requireAcademicRecord(await new AcademicPeriodRepository(db, actor.schoolId).lockTerm(termId));
    const repository = new AcademicResultRepository(db, actor.schoolId, termId);
    const offering = requireAcademicRecord(await repository.offering(offeringId));
    const account = await lockAcademicAccount(db, actor.schoolId, actor.userId);
    if (!account || account.status !== "ACTIVE" || account.role !== actor.role ||
      !await repository.subjectAssignment(actor.userId, offeringId)) {
      throw new ForbiddenError({ message: "Only the currently assigned subject teacher can enter scores." });
    }

    const enrollment = requireAcademicRecord(await repository.enrollment(offering.classId, enrollmentId));
    if (term.status !== "ACTIVE") throw new ConflictError({ message: "Score entry requires an active term." });
    if (enrollment.endedAt) throw new ConflictError({ message: "This enrollment has ended." });
    const credits = new AcademicCreditRepository(db, actor.schoolId, termId);
    if (!await credits.activation(enrollment.studentId)) {
      throw new ConflictError({ code: "ACADEMIC_CREDIT_REQUIRED", message: "Activate a student credit for this term before entering scores." });
    }

    const current = await repository.result(offeringId, enrollmentId);
    if ((current?.revision ?? 0) !== input.revision) {
      throw new ConflictError({ code: "RESULT_REVISION_CONFLICT", message: "The result changed. Reload it before saving scores." });
    }
    if (!current && input.scores.length === 0) {
      throw new BadRequestError({ message: "Enter at least one score to create a result." });
    }

    const rules = await resolveAcademicGrading(db, actor.schoolId, termId, offering);
    const values = calculateDraftValues(rules, input.scores);
    await repository.pinRules(offering.classId, rules);
    await credits.markUsed(enrollment.studentId);
    const result = current
      ? await repository.edit(offeringId, enrollmentId, values)
      : await repository.create(offeringId, enrollment, values);
    await auditAcademicAction(db, actor, "academic.result_saved", {
      termId, offeringId, enrollmentId, studentId: enrollment.studentId, resultId: result.id, revision: result.revision,
      components: changedAcademicComponents(current ? academicScoresSchema.parse(current.scores) : [], input.scores),
    });
    return academicResultView(result);
  });
}
