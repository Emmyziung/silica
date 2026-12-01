import { z } from "zod";

import { ConflictError } from "../../../shared/errors/http-errors.js";
import { auditAcademicAction, type AcademicAuditActor } from "../academic-audit.js";
import { academicIdSchema } from "../academic.schema.js";
import { requireAcademicRecord, requireActiveAcademicAdmin, writeAcademicRecord } from "../academic-transaction.js";
import { lockUsableCatalogEntry } from "../catalog/academic-catalog.service.js";
import { lockEditableTerm } from "../periods/academic-period.service.js";
import { AcademicAssignmentRepository } from "./academic-assignment.repository.js";
import { requireAssignableStaff } from "./academic-assignment.service.js";

export const classSubjectsSchema = z.strictObject({ subjects: z.array(z.strictObject({ subjectId: academicIdSchema, optional: z.boolean() })).max(100) })
  .refine(({ subjects }) => new Set(subjects.map(({ subjectId }) => subjectId)).size === subjects.length, "Each subject can occur once per class.");

export const teacherSubjectsSchema = z.strictObject({
  staffId: academicIdSchema,
  classes: z.array(z.strictObject({ classId: academicIdSchema, subjectIds: z.array(academicIdSchema).min(1).max(100)
    .refine((ids) => new Set(ids).size === ids.length) })).min(1).max(50),
}).refine(({ classes }) => new Set(classes.map(({ classId }) => classId)).size === classes.length);

export function configureClassSubjects(actor: AcademicAuditActor, termId: string, classId: string, { subjects }: z.infer<typeof classSubjectsSchema>) {
  const { schoolId } = actor;
  return writeAcademicRecord(schoolId, async (db) => {
    await lockEditableTerm(db, schoolId, termId);
    await requireActiveAcademicAdmin(db, actor);
    await lockUsableCatalogEntry(db, schoolId, "classes", classId);
    const scope = { schoolId, termId, classId };
    const existing = await db.academicSubjectOffering.findMany({ where: scope, select: {
      id: true, subjectId: true, optional: true, pinnedGrading: { select: { offeringId: true } },
      _count: { select: { assignments: true, exclusions: true, gradingConfigurations: true, resultCorrections: true } },
    } });
    const requested = new Map(subjects.map(({ subjectId, optional }) => [subjectId, optional]));
    const present = new Set(existing.map(({ subjectId }) => subjectId));
    for (const offering of existing) {
      const optional = requested.get(offering.subjectId);
      const where = { schoolId_termId_classId_id: { ...scope, id: offering.id } };
      if (optional === undefined) {
        if (offering.pinnedGrading || Object.values(offering._count).some((count) => count > 0)) {
          throw new ConflictError({ message: "A subject with teaching assignments or academic records must remain in the class." });
        }
        await db.academicSubjectOffering.delete({ where, select: { id: true } });
      } else if (optional !== offering.optional) {
        if (!optional && offering._count.exclusions > 0) {
          throw new ConflictError({ message: "Add the excluded students back before making this subject required." });
        }
        await db.academicSubjectOffering.update({ where, data: { optional }, select: { id: true } });
      }
    }
    for (const { subjectId, optional } of subjects) {
      if (present.has(subjectId)) continue;
      await lockUsableCatalogEntry(db, schoolId, "subjects", subjectId);
      await db.academicSubjectOffering.create({ data: { ...scope, subjectId, optional }, select: { id: true } });
    }
    return db.academicSubjectOffering.findMany({ where: scope, select: { id: true, termId: true, classId: true, subjectId: true, optional: true } });
  });
}

export function assignTeacherSubjects(actor: AcademicAuditActor, termId: string, { staffId, classes }: z.infer<typeof teacherSubjectsSchema>) {
  const { schoolId } = actor;
  return writeAcademicRecord(schoolId, async (db) => {
    await lockEditableTerm(db, schoolId, termId);
    await requireActiveAcademicAdmin(db, actor);
    await requireAssignableStaff(db, schoolId, staffId);
    const repository = new AcademicAssignmentRepository(db, schoolId, termId);
    for (const { classId, subjectIds } of classes) {
      await lockUsableCatalogEntry(db, schoolId, "classes", classId);
      for (const subjectId of subjectIds) {
        const offering = requireAcademicRecord(await db.academicSubjectOffering.findUnique({
          where: { schoolId_termId_classId_subjectId: { schoolId, termId, classId, subjectId } },
          select: { id: true, assignments: { where: { endedAt: null }, select: { staffId: true }, take: 1 } },
        }));
        const current = offering.assignments[0];
        if (current?.staffId === staffId) continue;
        if (current) throw new ConflictError({ message: "One of these class subjects already has a teacher. Replace that assignment first." });
        const assignment = await repository.createAssignment({ classId, staffId, subjectOfferingId: offering.id, startedById: actor.userId });
        await auditAcademicAction(db, actor, "academic.teacher_assigned", "TEACHING_ASSIGNMENT", assignment.id, {
          termId, classId, subjectOfferingId: offering.id, before: null, after: { staffId },
        });
      }
    }
    return { staffId };
  });
}
