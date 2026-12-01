import { z } from "zod";

import { AppError } from "../../../shared/errors/app-error.js";
import type { AcademicAuditActor } from "../academic-audit.js";
import { academicIdSchema } from "../academic.schema.js";
import { requireActiveAcademicAdmin, writeAcademicRecord } from "../academic-transaction.js";
import { lockUsableCatalogEntry } from "../catalog/academic-catalog.service.js";
import { AcademicEnrollmentRepository } from "../enrollments/academic-enrollment.repository.js";
import { lockEditableTerm } from "../periods/academic-period.service.js";
import { studentCreationSchema } from "./academic-student.schema.js";
import { createStudentProfileInTransaction } from "./academic-student.service.js";

const importStudent = studentCreationSchema.omit({ userId: true });
export const studentImportSchema = z.strictObject({
  placement: z.strictObject({ termId: academicIdSchema, classId: academicIdSchema }).optional(),
  rows: z.array(z.strictObject({ key: z.uuidv4(), number: z.number().int().min(2), student: z.unknown() })).min(1).max(100),
});

export async function importStudents(actor: AcademicAuditActor, { rows, placement }: z.infer<typeof studentImportSchema>) {
  const accepted: { row: number; studentId: string; admissionNumber: string }[] = [];
  const errors: { row: number; message: string }[] = [];
  for (const { key, number, student } of rows) {
    const parsed = importStudent.safeParse(student);
    if (!parsed.success) {
      errors.push({ row: number, message: parsed.error.issues.map(({ path, message }) => `${path.join(".") || "Student"}: ${message}`).join(". ") });
      continue;
    }
    try {
      const record = await writeAcademicRecord(actor.schoolId, async (db) => {
        if (placement) {
          await lockEditableTerm(db, actor.schoolId, placement.termId);
          await lockUsableCatalogEntry(db, actor.schoolId, "classes", placement.classId);
        }
        await requireActiveAcademicAdmin(db, actor);
        await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('silica:student-import:' || ${actor.schoolId} || ':' || ${key}, 0))`;
        const previous = await db.academicStudent.findUnique({ where: { schoolId_importKey: { schoolId: actor.schoolId, importKey: key } },
          select: { id: true, admissionNumber: true } });
        if (previous) return previous;
        const profile = await createStudentProfileInTransaction(db, actor.schoolId, parsed.data, key);
        if (placement) {
          await new AcademicEnrollmentRepository(db, actor.schoolId, placement.termId).create({
            classId: placement.classId, studentId: profile.id, startedById: actor.userId,
          });
        }
        return profile;
      });
      accepted.push({ row: number, studentId: record.id, admissionNumber: record.admissionNumber });
    } catch (error: unknown) {
      if (!(error instanceof AppError) || error.statusCode >= 500) throw error;
      errors.push({ row: number, message: error.message });
    }
  }
  return { accepted, errors };
}
