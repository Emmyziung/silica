import { randomInt } from "node:crypto";
import { withTenantTransaction, type TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError } from "../../../shared/errors/http-errors.js";
import { auditAcademicAction, type AcademicAuditActor } from "../academic-audit.js";
import { lockAcademicAccount, requireAcademicRecord, requireActiveAcademicAdmin, writeAcademicRecord } from "../academic-transaction.js";
import type { AcademicArchiveList } from "../academic.schema.js";
import { AcademicStudentRepository } from "./academic-student.repository.js";
import { updateParentEmail } from "./academic-guardian.service.js";
import type { StudentCreationInput, StudentProfileUpdate } from "./academic-student.schema.js";

async function verifyStudentAccount(db: TenantTransaction, schoolId: string, userId?: string | null) {
  if (!userId) return;
  const { role } = requireAcademicRecord(await lockAcademicAccount(db, schoolId, userId));
  if (role !== "STUDENT") throw new ConflictError({ message: "A student profile can only be linked to a student account." });
}

const studentIdAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

async function findUnusedStudentNumber(db: TenantTransaction, schoolId: string) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const admissionNumber = Array.from({ length: 8 }, () => studentIdAlphabet[randomInt(studentIdAlphabet.length)]).join("");
    if (!await db.academicStudent.findUnique({ where: { schoolId_admissionNumber: { schoolId, admissionNumber } }, select: { id: true } })) {
      return admissionNumber;
    }
  }
  throw new ConflictError({ message: "Could not generate a student ID. Try again." });
}

export function previewStudentNumber(schoolId: string) {
  return withTenantTransaction(schoolId, async (db) => ({ admissionNumber: await findUnusedStudentNumber(db, schoolId) }));
}

export async function createStudentProfileInTransaction(db: TenantTransaction, schoolId: string, input: StudentCreationInput, importKey?: string) {
  await verifyStudentAccount(db, schoolId, input.userId);
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('silica:student-number:' || ${schoolId}, 0))`;
  const admissionNumber = input.admissionNumber ?? await findUnusedStudentNumber(db, schoolId);
  return new AcademicStudentRepository(db, schoolId).create({ ...input, admissionNumber }, importKey);
}

export function createStudentProfile(schoolId: string, input: StudentCreationInput) {
  return writeAcademicRecord(schoolId, (db) => createStudentProfileInTransaction(db, schoolId, input));
}

export function getStudentProfile(schoolId: string, id: string) {
  return withTenantTransaction(schoolId, async (db) =>
    requireAcademicRecord(await new AcademicStudentRepository(db, schoolId).student(id)),
  );
}

export function listStudentProfiles(schoolId: string, page: AcademicArchiveList) {
  return withTenantTransaction(schoolId, (db) => new AcademicStudentRepository(db, schoolId).list(page), "RepeatableRead");
}

export function editStudentProfile(actor: AcademicAuditActor, id: string, input: StudentProfileUpdate) {
  const { schoolId } = actor;
  return writeAcademicRecord(schoolId, async (db) => {
    const repository = new AcademicStudentRepository(db, schoolId);
    const student = requireAcademicRecord(await repository.lockStudent(id));
    if (student.archivedAt) throw new ConflictError({ message: "An archived student profile cannot be edited." });
    await verifyStudentAccount(db, schoolId, input.userId);
    if (input.parentEmail !== undefined) await updateParentEmail(db, actor, id, student.parentEmail, input.parentEmail);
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
