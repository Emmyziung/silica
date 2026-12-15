import { z } from "zod";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError, ForbiddenError, NotFoundError } from "../../../shared/errors/http-errors.js";
import { academicIdSchema, academicNameSchema } from "../academic.schema.js";
import { requireAcademicRecord, writeAcademicRecord } from "../academic-transaction.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import type { ResultActor } from "../results/academic-result-context.js";
import { academicResultQueueSchema } from "../results/academic-result-lifecycle.schema.js";

const statuses = {
  results: z.enum(["", "DRAFT", "SUBMITTED", "APPROVED", "PUBLISHED"]),
  reports: z.enum(["", "COLLECTING", "READY_TO_SEND", "AWAITING_ADMIN", "APPROVED", "REJECTED"]),
  corrections: z.enum(["", "OPEN", "EXPIRED", "RESOLVED"]),
};
const filterFields = { termId: academicIdSchema, classId: academicIdSchema.optional() };
const savedFilters = z.discriminatedUnion("queue", [
  z.strictObject({ ...filterFields, queue: z.literal("reports"), status: statuses.reports }),
  z.strictObject({ ...filterFields, queue: z.literal("results"), subjectId: academicIdSchema.optional(), status: statuses.results }),
  z.strictObject({ ...filterFields, queue: z.literal("corrections"), subjectId: academicIdSchema.optional(), status: statuses.corrections }),
]);
export const savedFilterName = academicNameSchema.max(80);
export const savedResultFilterSchema = z.strictObject({ name: savedFilterName, filters: savedFilters });
type SavedFilter = z.infer<typeof savedResultFilterSchema>;

function owner(actor: ResultActor) {
  return { schoolId: actor.schoolId, userId: actor.userId };
}

export function listSavedResultFilters(actor: ResultActor) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const filters = await db.academicSavedResultFilter.findMany({ where: owner(actor), orderBy: [{ name: "asc" }, { id: "asc" }],
      select: { id: true, name: true, filters: true } });
    return filters.map((entry) => ({ ...entry, filters: savedFilters.parse(entry.filters) }));
  });
}

export function createSavedResultFilter(actor: ResultActor, input: SavedFilter) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    const { schoolId, userId } = actor;
    const { filters: filter } = input;
    requireAcademicRecord(await new AcademicPeriodRepository(db, schoolId).term(filter.termId));
    const subjectId = "subjectId" in filter ? filter.subjectId : undefined;
    academicResultQueueSchema.parse({ kind: filter.queue,
      ...(filter.classId ? { classId: filter.classId } : {}), ...(subjectId ? { subjectId } : {}),
      ...(filter.status ? { [filter.queue === "reports" ? "reportStatus" : filter.queue === "corrections" ? "correctionState" : "status"]: filter.status } : {}),
    });
    if (filter.classId || subjectId || actor.role === "TEACHER") {
      const staff = { userId, schoolId };
      const assignment = { schoolId, termId: filter.termId, endedAt: null, staff };
      const visible = await db.academicSubjectOffering.findFirst({ where: { schoolId, termId: filter.termId,
        ...(filter.classId ? { classId: filter.classId } : {}), ...(subjectId ? { subjectId } : {}),
        ...(actor.role === "TEACHER" ? { OR: [
          { assignments: { some: assignment } },
          { classroom: { teachingAssignments: { some: { ...assignment, subjectOfferingId: null } } } },
        ] } : {}),
      }, select: { id: true } });
      if (!visible && actor.role === "TEACHER") throw new ForbiddenError({ message: "Choose an assigned class or subject." });
      requireAcademicRecord(visible);
    }
    if (await db.academicSavedResultFilter.count({ where: owner(actor) }) >= 50) {
      throw new ConflictError({ message: "Remove a saved filter before adding another." });
    }
    return db.academicSavedResultFilter.create({ data: { ...owner(actor), name: input.name, filters: input.filters }, select: { id: true } });
  });
}

export function renameSavedResultFilter(actor: ResultActor, id: string, name: string) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    const updated = await db.academicSavedResultFilter.updateMany({ where: { ...owner(actor), id }, data: { name } });
    if (!updated.count) throw new NotFoundError();
    return { id };
  });
}

export function deleteSavedResultFilter(actor: ResultActor, id: string) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    const deleted = await db.academicSavedResultFilter.deleteMany({ where: { ...owner(actor), id } });
    if (!deleted.count) throw new NotFoundError();
    return { id };
  });
}
