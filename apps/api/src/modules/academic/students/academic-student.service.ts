import { withTenantTransaction, type TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError } from "../../../shared/errors/http-errors.js";
import { auditAcademicAction, type AcademicAuditActor } from "../academic-audit.js";
import { lockAcademicAccount, requireAcademicRecord, requireActiveAcademicAdmin, writeAcademicRecord } from "../academic-transaction.js";
import type { AcademicArchiveList } from "../academic.schema.js";
import { AcademicStudentRepository } from "./academic-student.repository.js";
import type { StudentProfileInput, StudentProfileUpdate } from "./academic-student.schema.js";

async function verifyStudentAccount(db: TenantTransaction, schoolId: string, userId?: string | null) {
  if (!userId) return;
  const { role } = requireAcademicRecord(await lockAcademicAccount(db, schoolId, userId));
  if (role !== "STUDENT") throw new ConflictError({ message: "A student profile can only be linked to a student account." });
}

export function createStudentProfile(schoolId: string, input: StudentProfileInput) {
  return writeAcademicRecord(schoolId, async (db) => {
    await verifyStudentAccount(db, schoolId, input.userId);
    return new AcademicStudentRepository(db, schoolId).create(input);
  });
}

export function getStudentProfile(schoolId: string, id: string) {
  return withTenantTransaction(schoolId, async (db) =>
    requireAcademicRecord(await new AcademicStudentRepository(db, schoolId).student(id)),
  );
}

export function listStudentProfiles(schoolId: string, page: AcademicArchiveList) {
  return withTenantTransaction(schoolId, (db) => new AcademicStudentRepository(db, schoolId).list(page), "RepeatableRead");
}

export function editStudentProfile(schoolId: string, id: string, input: StudentProfileUpdate) {
  return writeAcademicRecord(schoolId, async (db) => {
    const repository = new AcademicStudentRepository(db, schoolId);
    const student = requireAcademicRecord(await repository.lockStudent(id));
    if (student.archivedAt) throw new ConflictError({ message: "An archived student profile cannot be edited." });
    await verifyStudentAccount(db, schoolId, input.userId);
    return repository.update(id, input);
  });
}

export async function lockEnrollableStudent(db: TenantTransaction, schoolId: string, id: string) {
  const student = requireAcademicRecord(await new AcademicStudentRepository(db, schoolId).lockStudent(id));
  if (student.archivedAt) throw new ConflictError({ message: "An archived student cannot be enrolled." });
  return student;
}

export function archiveStudentProfile(actor: AcademicAuditActor, id: string) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    const repository = new AcademicStudentRepository(db, actor.schoolId);
    const student = requireAcademicRecord(await repository.lockStudent(id));
    await requireActiveAcademicAdmin(db, actor);
    if (student.archivedAt) return student;
    if (await repository.currentPlacement(id)) {
      throw new ConflictError({ message: "End the student's current enrollments in draft or active terms before archiving." });
    }
    const archivedAt = new Date();
    const archived = await repository.archive(id, archivedAt);
    await auditAcademicAction(db, actor, "academic.record_archived", "STUDENT", archived.id, {
      before: { archivedAt: null }, after: { archivedAt: archivedAt.toISOString() },
    });
    return archived;
  });
}
