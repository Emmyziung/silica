import { Prisma } from "../../../generated/prisma/client.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { lockSchoolStatus } from "../../../infrastructure/database/school-auth-lock.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import type { ResultActor } from "../results/academic-result-context.js";
import { applyImportRow, clearPendingImportRows, importInputLifetime, jobTarget, requireImportAccess, rowFailure } from "./academic-import.service.js";

type JobAddress = { schoolId: string; id: string };

async function workImport({ schoolId, id }: JobAddress) {
  return withTenantTransaction(schoolId, async (db) => {
    const schoolStatus = await lockSchoolStatus(db, schoolId);
    const [locked] = await db.$queryRaw<{ id: string }[]>`
      SELECT id FROM public.academic_import_jobs WHERE school_id = ${schoolId}::uuid AND id = ${id}::uuid
        AND (status IN ('QUEUED', 'RUNNING') OR expires_at <= CURRENT_TIMESTAMP)
      FOR UPDATE SKIP LOCKED
    `;
    if (!locked) return false;
    const where = { schoolId_id: { schoolId, id } };
    const job = await db.academicImportJob.findUniqueOrThrow({ where });
    if (job.expiresAt && job.expiresAt.getTime() <= Date.now()) {
      await clearPendingImportRows(db, schoolId, id);
      await db.academicImportJob.update({ where, data: { status: "EXPIRED", expiresAt: null } });
      return true;
    }
    if (schoolStatus !== "ACTIVE") {
      await db.academicImportJob.update({ where, data: { status: "FAILED", errorCode: "SCHOOL_UNAVAILABLE",
        expiresAt: new Date(Date.now() + importInputLifetime) } });
      return true;
    }
    const target = jobTarget(job);
    const actor: ResultActor = { schoolId, userId: job.requestedById, role: job.kind === "MARKS" ? "TEACHER" : "SCHOOL_ADMIN" };
    try {
      await requireImportAccess(db, actor, target);
    } catch (error) {
      const failure = rowFailure(error);
      if (!failure) throw error;
      await db.academicImportJob.update({ where, data: { status: "FAILED", errorCode: failure.code,
        expiresAt: new Date(Date.now() + importInputLifetime) } });
      return true;
    }
    const row = await db.academicImportRow.findFirstOrThrow({
      where: { schoolId, jobId: id, status: "PENDING" }, orderBy: { number: "asc" }, select: { number: true, input: true },
    });
    // Roll back a rejected row independently, including any writes it made before failing.
    await db.$executeRaw`SAVEPOINT apply_import_row`;
    let failure = null;
    try {
      await applyImportRow(db, actor, target, row.input, false);
    } catch (error) {
      await db.$executeRaw`ROLLBACK TO SAVEPOINT apply_import_row`;
      failure = rowFailure(error);
      if (!failure) {
        await db.academicImportJob.update({ where, data: { status: "FAILED", errorCode: "IMPORT_ROW_RETRY_REQUIRED",
          expiresAt: new Date(Date.now() + importInputLifetime) } });
        return true;
      }
    }
    await db.$executeRaw`RELEASE SAVEPOINT apply_import_row`;
    await db.academicImportRow.update({
      where: { schoolId_jobId_number: { schoolId, jobId: id, number: row.number } },
      data: { status: failure ? "REJECTED" : "SAVED", input: Prisma.DbNull, targetKey: null,
        errorCode: failure?.code ?? null, errorMessage: failure?.message ?? null },
    });
    const complete = job.savedRows + job.rejectedRows + 1 === job.expectedRows;
    await db.academicImportJob.update({ where, data: {
      status: complete ? "COMPLETED" : "RUNNING",
      ...(failure ? { rejectedRows: { increment: 1 } } : { savedRows: { increment: 1 } }),
    } });
    return true;
  });
}

export async function processAcademicImportWork() {
  // The queue reader can see routing metadata across schools. Rows are read only under tenant RLS.
  const jobs = await managementDatabase.$queryRaw<JobAddress[]>`
    SELECT school_id AS "schoolId", id FROM public.academic_import_jobs
    WHERE status IN ('QUEUED', 'RUNNING') OR expires_at <= CURRENT_TIMESTAMP
    ORDER BY updated_at, id LIMIT 16
  `;
  for (const address of jobs) {
    if (await workImport(address)) return true;
  }
  return false;
}
