import { isDeepStrictEqual } from "node:util";
import { Prisma } from "../../../generated/prisma/client.js";
import { withTenantTransaction, type TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { AppError } from "../../../shared/errors/app-error.js";
import { BadRequestError, ConflictError, ForbiddenError } from "../../../shared/errors/http-errors.js";
import { auditAcademicAction } from "../academic-audit.js";
import { pageWindow, type AcademicPage } from "../academic.schema.js";
import { lockAcademicAccount, requireAcademicRecord, writeAcademicRecord } from "../academic-transaction.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import type { ResultActor } from "../results/academic-result-context.js";
import { AcademicResultRepository } from "../results/academic-result.repository.js";
import { importAcademicDraft } from "../results/academic-result.service.js";
import { importStudentRow } from "../students/student-import.service.js";
import { marksImportRow, studentImportRow, type ImportInputRow, type ImportTarget } from "./academic-import.schema.js";

export const importInputLifetime = 24 * 60 * 60 * 1000;
const importTermChanged = () => new ConflictError({ message: "The active term changed. Start a new student import." });

export function jobTarget(job: { kind: "MARKS" | "STUDENTS"; termId: string; offeringId: string | null }): ImportTarget {
  return job.kind === "MARKS" ? { kind: "MARKS", termId: job.termId, offeringId: requireAcademicRecord(job.offeringId) } :
    { kind: "STUDENTS", termId: job.termId };
}

export async function requireImportAccess(db: TenantTransaction, actor: ResultActor, target: ImportTarget) {
  const account = await lockAcademicAccount(db, actor.schoolId, actor.userId);
  if (account?.status !== "ACTIVE" || account.role !== actor.role) throw new ForbiddenError();
  if (target.kind === "STUDENTS") {
    if (actor.role !== "SCHOOL_ADMIN") throw new ForbiddenError();
    const term = requireAcademicRecord(await new AcademicPeriodRepository(db, actor.schoolId).term(target.termId));
    if (term.status !== "ACTIVE") throw importTermChanged();
  } else {
    if (actor.role !== "TEACHER") throw new ForbiddenError();
    const repository = new AcademicResultRepository(db, actor.schoolId, target.termId);
    requireAcademicRecord(await repository.offering(target.offeringId));
    if (!await repository.subjectAssignment(actor.userId, target.offeringId)) throw new ForbiddenError();
  }
}

function validatedInput(kind: ImportTarget["kind"], input: unknown) {
  const parsed = (kind === "MARKS" ? marksImportRow : studentImportRow).safeParse(input);
  if (!parsed.success) {
    throw new BadRequestError({ message: parsed.error.issues.map(({ path, message }) =>
      `${path.length ? path.join(".") + " · " : ""}${message}`).join(" ").slice(0, 400) });
  }
  return parsed.data;
}

async function validateStudent(db: TenantTransaction, actor: ResultActor, { classId, student }: ReturnType<typeof studentImportRow.parse>) {
  const classroom = await db.academicClass.findFirst({ where: { schoolId: actor.schoolId, id: classId, archivedAt: null }, select: { id: true } });
  if (!classroom) throw new BadRequestError({ message: "Choose an active class in this school." });
  if (student.admissionNumber && await db.academicStudent.findFirst({
    where: { schoolId: actor.schoolId, admissionNumber: student.admissionNumber }, select: { id: true },
  })) throw new ConflictError({ message: "The admission number is already in use." });
}

export async function applyImportRow(db: TenantTransaction, actor: ResultActor, target: ImportTarget, input: unknown, preview: boolean) {
  const parsed = validatedInput(target.kind, input);
  if (target.kind === "MARKS" && "enrollmentId" in parsed) {
    const { enrollmentId, ...marks } = parsed;
    await importAcademicDraft(db, actor, { termId: target.termId, offeringId: target.offeringId, enrollmentId }, marks, preview);
  } else if ("student" in parsed) {
    if (preview) await validateStudent(db, actor, parsed);
    else await importStudentRow(db, actor, target.termId, parsed, importTermChanged());
  }
}

export function rowFailure(error: unknown) {
  if (error instanceof AppError && error.statusCode < 500) return { code: error.code, message: error.message.slice(0, 400) };
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    return { code: "CONFLICT", message: "An academic record already exists with conflicting details." };
  }
  return null;
}

export function previewAcademicImport(actor: ResultActor, target: ImportTarget, rows: ImportInputRow[]) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    await requireImportAccess(db, actor, target);
    const outcomes = [];
    for (const { number, input } of rows) {
      try {
        await applyImportRow(db, actor, target, input, true);
        outcomes.push({ number, error: null });
      } catch (error) {
        const failure = rowFailure(error);
        if (!failure) throw error;
        outcomes.push({ number, error: failure });
      }
    }
    return outcomes;
  }, "RepeatableRead");
}

const publicFields = { id: true, kind: true, termId: true, offeringId: true, status: true, expectedRows: true, stagedRows: true,
  savedRows: true, rejectedRows: true, expiresAt: true, errorCode: true, createdAt: true, updatedAt: true } as const;

export function listAcademicImports(actor: ResultActor, page: AcademicPage) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const where = { schoolId: actor.schoolId, requestedById: actor.userId };
    const records = await db.academicImportJob.findMany({ where, ...pageWindow(page), orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: publicFields });
    return { records, total: await db.academicImportJob.count({ where }) };
  }, "RepeatableRead");
}

export function readAcademicImport(actor: ResultActor, id: string, page: AcademicPage) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const job = requireAcademicRecord(await db.academicImportJob.findFirst({
      where: { schoolId: actor.schoolId, id, requestedById: actor.userId }, select: publicFields,
    }));
    const where = { schoolId: actor.schoolId, jobId: id, status: "REJECTED" as const };
    const errors = await db.academicImportRow.findMany({ where, ...pageWindow(page), orderBy: { number: "asc" },
      select: { number: true, errorCode: true, errorMessage: true } });
    return { ...job, errors, errorTotal: await db.academicImportRow.count({ where }) };
  }, "RepeatableRead");
}

export function createAcademicImport(actor: ResultActor, input: ImportTarget & { id: string; expectedRows: number }) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    await requireImportAccess(db, actor, input);
    const { id, kind, termId, expectedRows } = input;
    const where = { schoolId_id: { schoolId: actor.schoolId, id } };
    const offeringId = input.kind === "MARKS" ? input.offeringId : null;
    const existing = await db.academicImportJob.findUnique({ where, select: { ...publicFields, requestedById: true } });
    if (existing) {
      if (existing.requestedById !== actor.userId) throw new ConflictError({ message: "This import reference is already in use." });
      if (existing.kind !== kind || existing.termId !== termId || existing.offeringId !== offeringId || existing.expectedRows !== expectedRows) {
        throw new ConflictError({ message: "The staged import changed. Start a new import." });
      }
      return { id, status: existing.status };
    }
    await db.academicImportJob.create({ data: { schoolId: actor.schoolId, id, requestedById: actor.userId, kind, termId, offeringId,
      expectedRows, expiresAt: new Date(Date.now() + importInputLifetime) }, select: { id: true } });
    return { id, status: "STAGING" as const };
  });
}

async function lockOwnedJob(db: TenantTransaction, actor: ResultActor, id: string) {
  await db.$queryRaw`SELECT id FROM public.academic_import_jobs
    WHERE school_id = ${actor.schoolId}::uuid AND id = ${id}::uuid AND requested_by_id = ${actor.userId}::uuid FOR UPDATE`;
  return requireAcademicRecord(await db.academicImportJob.findFirst({ where: { schoolId: actor.schoolId, id, requestedById: actor.userId } }));
}

export function stageAcademicImport(actor: ResultActor, jobId: string, rows: ImportInputRow[]) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    const job = await lockOwnedJob(db, actor, jobId);
    if (job.status !== "STAGING" || !job.expiresAt || job.expiresAt.getTime() <= Date.now()) {
      throw new ConflictError({ message: "This import is no longer accepting rows." });
    }
    await requireImportAccess(db, actor, jobTarget(job));
    const existing = await db.academicImportRow.findMany({
      where: { schoolId: actor.schoolId, jobId, number: { in: rows.map(({ number }) => number) } },
      select: { number: true, input: true },
    });
    const byNumber = new Map(existing.map(({ number, input }) => [number, input]));
    const fresh = rows.flatMap(({ number, input }) => {
      const normalized = validatedInput(job.kind, input);
      if (byNumber.has(number)) {
        if (!isDeepStrictEqual(byNumber.get(number), normalized)) throw new ConflictError({ message: "A staged spreadsheet row changed." });
        return [];
      }
      const targetKey = "enrollmentId" in normalized ? normalized.enrollmentId : normalized.student.admissionNumber ?? null;
      return [{ schoolId: actor.schoolId, jobId, number, input: normalized, targetKey }];
    });
    if (job.stagedRows + fresh.length > job.expectedRows) throw new BadRequestError({ message: "The import contains more rows than confirmed." });
    if (fresh.length) await db.academicImportRow.createMany({ data: fresh });
    const { stagedRows } = await db.academicImportJob.update({ where: { schoolId_id: { schoolId: actor.schoolId, id: jobId } },
      data: { stagedRows: { increment: fresh.length }, expiresAt: new Date(Date.now() + importInputLifetime) }, select: { stagedRows: true } });
    return { stagedRows };
  });
}

export async function clearPendingImportRows(db: TenantTransaction, schoolId: string, id: string) {
  await db.academicImportRow.updateMany({ where: { schoolId, jobId: id, status: "PENDING" },
    data: { status: "CANCELLED", input: Prisma.DbNull, targetKey: null } });
}

export function changeAcademicImport(actor: ResultActor, id: string, action: "start" | "retry" | "cancel") {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    const job = await lockOwnedJob(db, actor, id);
    const where = { schoolId_id: { schoolId: actor.schoolId, id } };
    if (action === "cancel") {
      if (job.status === "CANCELLED") return { id, status: job.status };
      if (!["STAGING", "QUEUED", "RUNNING", "FAILED"].includes(job.status)) {
        throw new ConflictError({ message: "This import has already finished." });
      }
      await clearPendingImportRows(db, actor.schoolId, id);
      await auditAcademicAction(db, actor, "academic.import_cancelled", "IMPORT_JOB", id, { kind: job.kind, savedRows: job.savedRows });
      return db.academicImportJob.update({ where, data: { status: "CANCELLED", expiresAt: null }, select: { id: true, status: true } });
    }
    await requireImportAccess(db, actor, jobTarget(job));
    if (action === "start" && ["QUEUED", "RUNNING", "COMPLETED"].includes(job.status)) return { id, status: job.status };
    if ((action === "start" && (job.status !== "STAGING" || job.stagedRows !== job.expectedRows)) ||
      (action === "retry" && job.status !== "FAILED") || !job.expiresAt || job.expiresAt.getTime() <= Date.now()) {
      throw new ConflictError({ message: "This import is not ready to start or retry." });
    }
    await auditAcademicAction(db, actor, action === "start" ? "academic.import_started" : "academic.import_retried",
      "IMPORT_JOB", id, { kind: job.kind, termId: job.termId, rows: job.expectedRows });
    return db.academicImportJob.update({ where, data: { status: "QUEUED", expiresAt: null, errorCode: null }, select: { id: true, status: true } });
  });
}
