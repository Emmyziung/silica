import { Prisma } from "../../../generated/prisma/client.js";
import { withTenantTransaction, type TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError } from "../../../shared/errors/http-errors.js";
import { auditAcademicAction, type AcademicAuditActor } from "../academic-audit.js";
import { requireAcademicRecord, writeAcademicRecord } from "../academic-transaction.js";
import { AcademicCatalogRepository, type CatalogKind } from "./academic-catalog.repository.js";
import type { CatalogList } from "./academic-catalog.schema.js";

export async function lockUsableCatalogEntry(db: TenantTransaction, schoolId: string, kind: CatalogKind, id: string) {
  const entry = requireAcademicRecord(await new AcademicCatalogRepository(db, schoolId, kind).lockEntry(id));
  if (entry.archivedAt) throw new ConflictError({ message: "An archived entry cannot be used for new term records." });
  return entry;
}

async function lockClassCatalog(db: TenantTransaction, schoolId: string) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('silica:class-catalog:' || ${schoolId}, 0))`;
}

export function createCatalogEntry(schoolId: string, kind: CatalogKind, name: string, parallelGroup?: string | null) {
  return writeAcademicRecord(schoolId, async (db) => {
    if (kind === "classes") await lockClassCatalog(db, schoolId);
    return new AcademicCatalogRepository(db, schoolId, kind).create(name, parallelGroup);
  });
}

export function ensureStarterClass(schoolId: string) {
  return writeAcademicRecord(schoolId, async (db) => {
    await lockClassCatalog(db, schoolId);
    if (await db.academicClass.count({ where: { schoolId } })) return null;
    return new AcademicCatalogRepository(db, schoolId, "classes").create("Class 1");
  });
}

export async function removeUnusedClass(schoolId: string, id: string) {
  try {
    return await writeAcademicRecord(schoolId, async (db) => {
      await lockClassCatalog(db, schoolId);
      requireAcademicRecord(await new AcademicCatalogRepository(db, schoolId, "classes").lockEntry(id));
      if (await db.academicEnrollment.count({ where: { schoolId, classId: id } })) {
        throw new ConflictError({ message: "This class has current or past enrollments and cannot be deleted." });
      }
      await db.academicClass.delete({ where: { schoolId_id: { schoolId, id } }, select: { id: true } });
      return { id };
    });
  } catch (error: unknown) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
      throw new ConflictError({ message: "This class is already used in academic records and cannot be deleted." });
    }
    throw error;
  }
}

export function getCatalogEntry(schoolId: string, kind: CatalogKind, id: string) {
  return withTenantTransaction(schoolId, async (db) =>
    requireAcademicRecord(await new AcademicCatalogRepository(db, schoolId, kind).entry(id)),
  );
}

export function listCatalogEntries(schoolId: string, kind: CatalogKind, query: CatalogList) {
  return withTenantTransaction(schoolId, (db) => new AcademicCatalogRepository(db, schoolId, kind).list(query), "RepeatableRead");
}

export function renameCatalogEntry(schoolId: string, kind: CatalogKind, id: string, name: string, parallelGroup?: string | null) {
  return writeAcademicRecord(schoolId, async (db) => {
    const repository = new AcademicCatalogRepository(db, schoolId, kind);
    const entry = requireAcademicRecord(await repository.lockEntry(id));
    if (entry.archivedAt) throw new ConflictError({ message: "An archived entry cannot be edited." });
    return repository.update(id, { name, ...(kind === "classes" && parallelGroup !== undefined ? { parallelGroup } : {}) });
  });
}

export function archiveCatalogEntry(actor: AcademicAuditActor, kind: CatalogKind, id: string) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    const repository = new AcademicCatalogRepository(db, actor.schoolId, kind);
    const entry = requireAcademicRecord(await repository.lockEntry(id));
    if (entry.archivedAt) return entry;
    const archivedAt = new Date();
    const archived = await repository.update(id, { archivedAt });
    await auditAcademicAction(db, actor, "academic.record_archived", kind === "classes" ? "CLASS" : "SUBJECT", archived.id, {
      before: { archivedAt: null }, after: { archivedAt: archivedAt.toISOString() },
    });
    return archived;
  });
}
