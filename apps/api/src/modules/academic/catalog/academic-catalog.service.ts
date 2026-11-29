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

export function createCatalogEntry(schoolId: string, kind: CatalogKind, name: string) {
  return writeAcademicRecord(schoolId, (db) => new AcademicCatalogRepository(db, schoolId, kind).create(name));
}

export function getCatalogEntry(schoolId: string, kind: CatalogKind, id: string) {
  return withTenantTransaction(schoolId, async (db) =>
    requireAcademicRecord(await new AcademicCatalogRepository(db, schoolId, kind).entry(id)),
  );
}

export function listCatalogEntries(schoolId: string, kind: CatalogKind, query: CatalogList) {
  return withTenantTransaction(schoolId, (db) => new AcademicCatalogRepository(db, schoolId, kind).list(query), "RepeatableRead");
}

export function renameCatalogEntry(schoolId: string, kind: CatalogKind, id: string, name: string) {
  return writeAcademicRecord(schoolId, async (db) => {
    const repository = new AcademicCatalogRepository(db, schoolId, kind);
    const entry = requireAcademicRecord(await repository.lockEntry(id));
    if (entry.archivedAt) throw new ConflictError({ message: "An archived entry cannot be edited." });
    return repository.update(id, { name });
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
