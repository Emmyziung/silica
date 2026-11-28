import { withTenantTransaction, type TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError } from "../../../shared/errors/http-errors.js";
import { lockAcademicAccount, requireAcademicRecord, writeAcademicRecord } from "../academic-transaction.js";
import type { AcademicPage } from "../academic.schema.js";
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

export function listStudentProfiles(schoolId: string, page: AcademicPage) {
  return withTenantTransaction(schoolId, (db) => new AcademicStudentRepository(db, schoolId).list(page));
}

export function editStudentProfile(schoolId: string, id: string, input: StudentProfileUpdate) {
  return writeAcademicRecord(schoolId, async (db) => {
    const repository = new AcademicStudentRepository(db, schoolId);
    requireAcademicRecord(await repository.student(id));
    await verifyStudentAccount(db, schoolId, input.userId);
    return repository.update(id, input);
  });
}
