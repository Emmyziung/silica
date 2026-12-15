import { z } from "zod";
import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";

import { AppError } from "../../../shared/errors/app-error.js";
import { ConflictError } from "../../../shared/errors/http-errors.js";
import type { AcademicAuditActor } from "../academic-audit.js";
import { academicIdSchema } from "../academic.schema.js";
import { requireActiveAcademicAdmin, writeAcademicRecord } from "../academic-transaction.js";
import { lockUsableCatalogEntry } from "../catalog/academic-catalog.service.js";
import { AcademicEnrollmentRepository } from "../enrollments/academic-enrollment.repository.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import { getActiveAcademicTerm } from "../periods/academic-period.service.js";
import { studentCreationSchema } from "./academic-student.schema.js";
import { createStudentProfileInTransaction } from "./academic-student.service.js";

export const importStudent = studentCreationSchema.omit({ userId: true });
export const studentImportSchema = z.strictObject({
  expectedActiveTermId: academicIdSchema.optional(),
  rows: z.array(z.strictObject({ key: z.uuidv4(), number: z.number().int().min(2), classId: academicIdSchema, student: z.unknown() })).min(1).max(100),
});

export async function importStudentRow(db: TenantTransaction, actor: AcademicAuditActor, termId: string,
  { key, classId, student }: { key: string; classId: string; student: z.infer<typeof importStudent> }, termChanged: ConflictError) {
  const lockedTerm = await new AcademicPeriodRepository(db, actor.schoolId).lockTerm(termId);
  if (lockedTerm?.status !== "ACTIVE") throw termChanged;
  await lockUsableCatalogEntry(db, actor.schoolId, "classes", classId);
  await requireActiveAcademicAdmin(db, actor);
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('silica:student-import:' || ${actor.schoolId} || ':' || ${key}, 0))`;
  const previous = await db.academicStudent.findUnique({ where: { schoolId_importKey: { schoolId: actor.schoolId, importKey: key } },
    select: { id: true, admissionNumber: true } });
  if (previous) return previous;
  const profile = await createStudentProfileInTransaction(db, actor.schoolId, student, key);
  await new AcademicEnrollmentRepository(db, actor.schoolId, termId).create({
    classId, studentId: profile.id, startedById: actor.userId,
  });
  return profile;
}

export async function importStudents(actor: AcademicAuditActor, { rows, expectedActiveTermId }: z.infer<typeof studentImportSchema>) {
  const term = await getActiveAcademicTerm(actor.schoolId);
  if (!term) throw new ConflictError({ message: "Activate an academic term before importing students." });
  const termChanged = new ConflictError({ message: "The active term changed. Reload the Students page before importing." });
  if (expectedActiveTermId && expectedActiveTermId !== term.id) throw termChanged;
  const accepted: { row: number; studentId: string; admissionNumber: string }[] = [];
  const errors: { row: number; message: string }[] = [];
  for (const { key, number, classId, student } of rows) {
    const parsed = importStudent.safeParse(student);
    if (!parsed.success) {
      errors.push({ row: number, message: parsed.error.issues.map(({ path, message }) => `${path.join(".") || "Student"}: ${message}`).join(". ") });
      continue;
    }
    try {
      const record = await writeAcademicRecord(actor.schoolId, (db) =>
        importStudentRow(db, actor, term.id, { key, classId, student: parsed.data }, termChanged));
      accepted.push({ row: number, studentId: record.id, admissionNumber: record.admissionNumber });
    } catch (error: unknown) {
      if (!(error instanceof AppError) || error === termChanged || error.statusCode >= 500) throw error;
      errors.push({ row: number, message: error.message });
    }
  }
  return { accepted, errors };
}
