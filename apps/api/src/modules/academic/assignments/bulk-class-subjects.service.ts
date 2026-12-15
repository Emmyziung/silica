import { z } from "zod";
import { withTenantTransaction, type TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError } from "../../../shared/errors/http-errors.js";
import { auditAcademicAction, type AcademicAuditActor } from "../academic-audit.js";
import { academicIdSchema } from "../academic.schema.js";
import { requireAcademicRecord, requireActiveAcademicAdmin, writeAcademicRecord } from "../academic-transaction.js";
import { lockUsableCatalogEntry } from "../catalog/academic-catalog.service.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import { lockEditableTerm } from "../periods/academic-period.service.js";
import { reviewVersion } from "../results/academic-report-state.js";
import { classSubjectsSchema } from "./class-subjects.service.js";

export const bulkClassSubjectsSchema = z.strictObject({
  classIds: z.array(academicIdSchema).min(1).max(50)
    .refine((ids) => new Set(ids).size === ids.length, "Select each class once."),
  subjects: classSubjectsSchema.shape.subjects.min(1),
});
export const applyBulkClassSubjectsSchema = bulkClassSubjectsSchema.extend({ preview: z.string().regex(/^[a-f0-9]{64}$/u) });
type Selection = z.infer<typeof bulkClassSubjectsSchema>;

async function planSubjects(db: TenantTransaction, schoolId: string, termId: string, { classIds, subjects }: Selection) {
  const classes = await db.academicClass.findMany({ where: { schoolId, id: { in: classIds }, archivedAt: null },
    select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }] });
  const catalog = await db.academicSubject.findMany({ where: { schoolId, id: { in: subjects.map(({ subjectId }) => subjectId) }, archivedAt: null },
    select: { id: true, name: true } });
  if (classIds.length !== classes.length || subjects.length !== catalog.length) {
    throw new ConflictError({ message: "Every selected class and subject must be active in this school." });
  }
  const offerings = await db.academicSubjectOffering.findMany({
    where: { schoolId, termId, classId: { in: classIds }, subjectId: { in: subjects.map(({ subjectId }) => subjectId) } },
    select: { classId: true, subjectId: true, optional: true },
  });
  const current = new Map(offerings.map(({ classId, subjectId, optional }) => [classId + "/" + subjectId, optional]));
  const names = new Map(catalog.map(({ id, name }) => [id, name]));
  const rows = classes.map(({ id: classId, name }) => ({
    classId, name, subjects: subjects.map(({ subjectId, optional }) => {
      const offered = current.get(classId + "/" + subjectId);
      const action = offered === undefined ? "ADD" : offered === optional ? "PRESENT" : "CONFLICT";
      return { subjectId, name: names.get(subjectId)!, optional, action };
    }),
  }));
  return { rows, preview: reviewVersion([termId, rows]) };
}

export function previewBulkClassSubjects(actor: AcademicAuditActor, termId: string, input: Selection) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const term = requireAcademicRecord(await new AcademicPeriodRepository(db, actor.schoolId).term(termId));
    if (term.status === "CLOSED") throw new ConflictError({ message: "Choose an editable term." });
    return planSubjects(db, actor.schoolId, termId, input);
  }, "RepeatableRead");
}

export function applyBulkClassSubjects(actor: AcademicAuditActor, termId: string, input: Selection & { preview: string }) {
  const { schoolId } = actor;
  return writeAcademicRecord(schoolId, async (db) => {
    await lockEditableTerm(db, schoolId, termId);
    await requireActiveAcademicAdmin(db, actor);
    for (const id of [...input.classIds].sort()) await lockUsableCatalogEntry(db, schoolId, "classes", id);
    for (const id of input.subjects.map(({ subjectId }) => subjectId).sort()) await lockUsableCatalogEntry(db, schoolId, "subjects", id);
    const plan = await planSubjects(db, schoolId, termId, input);
    if (plan.preview !== input.preview) throw new ConflictError({ message: "Class subjects changed. Review the selection again." });
    const additions = plan.rows.flatMap(({ classId, subjects }) => subjects
      .filter(({ action }) => action === "ADD")
      .map(({ subjectId, optional }) => ({ schoolId, termId, classId, subjectId, optional })));
    if (additions.length) {
      await db.academicSubjectOffering.createMany({ data: additions });
      await auditAcademicAction(db, actor, "academic.class_subjects_added_in_bulk", "TERM", termId, {
        additions: additions.map(({ classId, subjectId, optional }) => ({ classId, subjectId, optional })),
      });
    }
    return { added: additions.length };
  });
}
