import { withTenantTransaction, type TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError } from "../../../shared/errors/http-errors.js";
import { auditAcademicAction, type AcademicAuditActor } from "../academic-audit.js";
import { lockAcademicAccount, requireAcademicRecord, writeAcademicRecord } from "../academic-transaction.js";
import { AcademicCatalogRepository } from "../catalog/academic-catalog.repository.js";
import { lockUsableCatalogEntry } from "../catalog/academic-catalog.service.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import { lockEditableTerm } from "../periods/academic-period.service.js";
import { AcademicStaffRepository } from "../staff/academic-staff.repository.js";
import { requireEligibleTeachingAccount } from "../staff/academic-staff.service.js";
import { AcademicAssignmentRepository } from "./academic-assignment.repository.js";
import type { AcademicAssignmentList, ClassTeacherInput, SubjectOfferingInput } from "./academic-assignment.schema.js";

interface AssignmentScope extends AcademicAuditActor {
  termId: string;
}

export async function requireAssignableStaff(db: TenantTransaction, schoolId: string, staffId: string) {
  const repository = new AcademicStaffRepository(db, schoolId);
  const staff = requireAcademicRecord(await repository.staff(staffId));
  requireEligibleTeachingAccount(requireAcademicRecord(await lockAcademicAccount(db, schoolId, staff.userId)));
}

export function createClassTeacher(scope: AssignmentScope, input: ClassTeacherInput) {
  const { schoolId, termId, userId } = scope;
  return writeAcademicRecord(schoolId, async (db) => {
    await lockEditableTerm(db, schoolId, termId);
    await lockUsableCatalogEntry(db, schoolId, "classes", input.classId);
    await requireAssignableStaff(db, schoolId, input.staffId);
    const assignment = await new AcademicAssignmentRepository(db, schoolId, termId).createAssignment({ ...input, startedById: userId });
    await auditAcademicAction(db, scope, "academic.teacher_assigned", "TEACHING_ASSIGNMENT", assignment.id, {
      termId, classId: input.classId, subjectOfferingId: null, before: null, after: { staffId: input.staffId },
    });
    return assignment;
  });
}

export function createSubjectOffering(scope: AssignmentScope, input: SubjectOfferingInput) {
  const { schoolId, termId, userId } = scope;
  return writeAcademicRecord(schoolId, async (db) => {
    await lockEditableTerm(db, schoolId, termId);
    await lockUsableCatalogEntry(db, schoolId, "classes", input.classId);
    await lockUsableCatalogEntry(db, schoolId, "subjects", input.subjectId);
    await requireAssignableStaff(db, schoolId, input.staffId);
    const repository = new AcademicAssignmentRepository(db, schoolId, termId);
    const offering = await repository.createOffering(input.classId, input.subjectId);
    const assignment = await repository.createAssignment({
      classId: input.classId, staffId: input.staffId, subjectOfferingId: offering.id, startedById: userId,
    });
    await auditAcademicAction(db, scope, "academic.teacher_assigned", "TEACHING_ASSIGNMENT", assignment.id, {
      termId, classId: input.classId, subjectOfferingId: offering.id, before: null, after: { staffId: input.staffId },
    });
    return { ...offering, assignment };
  });
}

export function replaceTeachingAssignment(scope: AssignmentScope, id: string, staffId: string) {
  const { schoolId, termId, userId } = scope;
  return writeAcademicRecord(schoolId, async (db) => {
    await lockEditableTerm(db, schoolId, termId);
    const repository = new AcademicAssignmentRepository(db, schoolId, termId);
    const previous = requireAcademicRecord(await repository.assignment(id));
    if (previous.endedAt) throw new ConflictError({ message: "The assignment has already ended." });
    await requireAssignableStaff(db, schoolId, staffId);
    if (previous.staffId === staffId) return previous;
    const changedAt = new Date(Math.max(Date.now(), previous.startedAt.getTime()));
    await repository.endAssignment(previous.id, changedAt, userId);
    const replacement = await repository.createAssignment({
      classId: previous.classId, subjectOfferingId: previous.subjectOfferingId, staffId,
      startedById: userId, startedAt: changedAt,
    });
    await auditAcademicAction(db, scope, "academic.teacher_replaced", "TEACHING_ASSIGNMENT", replacement.id, {
      termId, classId: previous.classId, subjectOfferingId: previous.subjectOfferingId,
      before: { assignmentId: previous.id, staffId: previous.staffId },
      after: { assignmentId: replacement.id, staffId, changedAt: changedAt.toISOString() },
    });
    return replacement;
  });
}

async function listTermRecords(schoolId: string, termId: string, query: AcademicAssignmentList, kind: "offerings" | "assignments") {
  return withTenantTransaction(schoolId, async (db) => {
    requireAcademicRecord(await new AcademicPeriodRepository(db, schoolId).term(termId));
    if (query.classId) requireAcademicRecord(await new AcademicCatalogRepository(db, schoolId, "classes").entry(query.classId));
    const repository = new AcademicAssignmentRepository(db, schoolId, termId);
    return kind === "offerings" ? repository.listOfferings(query) : repository.listAssignments(query);
  }, "RepeatableRead");
}

export function listSubjectOfferings(schoolId: string, termId: string, query: AcademicAssignmentList) {
  return listTermRecords(schoolId, termId, query, "offerings");
}

export function listTeachingAssignments(schoolId: string, termId: string, query: AcademicAssignmentList) {
  return listTermRecords(schoolId, termId, query, "assignments");
}
