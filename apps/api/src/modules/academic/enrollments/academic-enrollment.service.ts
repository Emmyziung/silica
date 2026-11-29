import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError } from "../../../shared/errors/http-errors.js";
import { auditAcademicAction, type AcademicAuditActor } from "../academic-audit.js";
import { requireAcademicRecord, requireActiveAcademicAdmin, writeAcademicRecord } from "../academic-transaction.js";
import { AcademicCatalogRepository } from "../catalog/academic-catalog.repository.js";
import { lockUsableCatalogEntry } from "../catalog/academic-catalog.service.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import { lockEditableTerm } from "../periods/academic-period.service.js";
import { transferAcademicResults } from "../results/academic-result-transfer.js";
import { AcademicStudentRepository } from "../students/academic-student.repository.js";
import { lockEnrollableStudent } from "../students/academic-student.service.js";
import { AcademicEnrollmentRepository } from "./academic-enrollment.repository.js";
import type { EnrollmentInput, EnrollmentList } from "./academic-enrollment.schema.js";

interface EnrollmentScope extends AcademicAuditActor {
  termId: string;
}

export function createAcademicEnrollment({ schoolId, termId, userId }: EnrollmentScope, input: EnrollmentInput) {
  return writeAcademicRecord(schoolId, async (db) => {
    await lockEditableTerm(db, schoolId, termId);
    await lockUsableCatalogEntry(db, schoolId, "classes", input.classId);
    await lockEnrollableStudent(db, schoolId, input.studentId);
    return new AcademicEnrollmentRepository(db, schoolId, termId).create({ ...input, startedById: userId });
  });
}

export function transferAcademicEnrollment(scope: EnrollmentScope, id: string, classId: string) {
  const { schoolId, termId, userId } = scope;
  return writeAcademicRecord(schoolId, async (db) => {
    await lockEditableTerm(db, schoolId, termId);
    const repository = new AcademicEnrollmentRepository(db, schoolId, termId);
    const previous = requireAcademicRecord(await repository.enrollment(id));
    if (previous.endedAt) throw new ConflictError({ message: "The enrollment has already ended." });
    if (previous.classId === classId) return { ...previous, resultTransfer: [] };
    await lockUsableCatalogEntry(db, schoolId, "classes", classId);
    await lockEnrollableStudent(db, schoolId, previous.studentId);
    const changedAt = new Date(Math.max(Date.now(), previous.startedAt.getTime()));
    await repository.end(id, changedAt, userId, "TRANSFER");
    const enrollment = await repository.create({ classId, studentId: previous.studentId, startedAt: changedAt, startedById: userId });
    const resultTransfer = await transferAcademicResults(db, scope, termId, previous.id, enrollment);
    await auditAcademicAction(db, scope, "academic.enrollment_transferred", "ENROLLMENT", enrollment.id, {
      termId, studentId: previous.studentId,
      before: { enrollmentId: previous.id, classId: previous.classId },
      after: { enrollmentId: enrollment.id, classId, transferredAt: changedAt.toISOString() },
    });
    return { ...enrollment, resultTransfer };
  });
}

export function withdrawAcademicEnrollment(scope: EnrollmentScope, id: string) {
  const { schoolId, termId, userId } = scope;
  return writeAcademicRecord(schoolId, async (db) => {
    await lockEditableTerm(db, schoolId, termId);
    await requireActiveAcademicAdmin(db, scope);
    const repository = new AcademicEnrollmentRepository(db, schoolId, termId);
    const enrollment = requireAcademicRecord(await repository.enrollment(id));
    if (enrollment.endReason === "WITHDRAWAL") return enrollment;
    if (enrollment.endedAt) throw new ConflictError({ message: "The enrollment has already ended." });
    const endedAt = new Date(Math.max(Date.now(), enrollment.startedAt.getTime()));
    const withdrawn = await repository.end(id, endedAt, userId, "WITHDRAWAL");
    await auditAcademicAction(db, scope, "academic.enrollment_withdrawn", "ENROLLMENT", enrollment.id, {
      termId, studentId: enrollment.studentId, classId: enrollment.classId,
      before: { endedAt: null }, after: { endedAt: endedAt.toISOString(), endReason: "WITHDRAWAL" },
    });
    return withdrawn;
  });
}

export function getAcademicEnrollment(schoolId: string, termId: string, id: string) {
  return withTenantTransaction(schoolId, async (db) =>
    requireAcademicRecord(await new AcademicEnrollmentRepository(db, schoolId, termId).enrollment(id)),
  );
}

export function listAcademicEnrollments(schoolId: string, termId: string, query: EnrollmentList) {
  return withTenantTransaction(schoolId, async (db) => {
    requireAcademicRecord(await new AcademicPeriodRepository(db, schoolId).term(termId));
    if (query.classId) requireAcademicRecord(await new AcademicCatalogRepository(db, schoolId, "classes").entry(query.classId));
    if (query.studentId) requireAcademicRecord(await new AcademicStudentRepository(db, schoolId).student(query.studentId));
    return new AcademicEnrollmentRepository(db, schoolId, termId).list(query);
  }, "RepeatableRead");
}
