import { Prisma } from "../../../generated/prisma/client.js";
import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { pageWindow } from "../academic.schema.js";
import type { CatalogList } from "./academic-catalog.schema.js";

export type CatalogKind = "classes" | "subjects";

const catalogTables = {
  classes: Prisma.sql`public.academic_classes`,
  subjects: Prisma.sql`public.academic_subjects`,
};

const fields = { id: true, name: true, archivedAt: true } as const;
const classFields = { ...fields, parallelGroup: true } as const;

export class AcademicCatalogRepository {
  constructor(
    private readonly db: TenantTransaction,
    private readonly schoolId: string,
    private readonly kind: CatalogKind,
  ) {}

  entry(id: string) {
    const args = { where: { schoolId_id: { schoolId: this.schoolId, id } }, select: fields };
    return this.kind === "classes" ? this.db.academicClass.findUnique({ ...args, select: classFields }) : this.db.academicSubject.findUnique(args);
  }

  async lockEntry(id: string) {
    await this.db.$queryRaw`
      SELECT id FROM ${catalogTables[this.kind]}
       WHERE school_id = ${this.schoolId}::uuid AND id = ${id}::uuid FOR UPDATE
    `;
    return this.entry(id);
  }

  create(name: string, parallelGroup?: string | null) {
    const args = { data: { schoolId: this.schoolId, name }, select: fields };
    return this.kind === "classes" ? this.db.academicClass.create({ data: { ...args.data, parallelGroup: parallelGroup ?? null }, select: classFields }) : this.db.academicSubject.create(args);
  }

  update(id: string, data: { name: string; parallelGroup?: string | null } | { archivedAt: Date }) {
    const args = { where: { schoolId_id: { schoolId: this.schoolId, id } }, data, select: fields };
    return this.kind === "classes" ? this.db.academicClass.update({ ...args, select: classFields }) : this.db.academicSubject.update(args);
  }

  async list({ includeArchived, ...page }: CatalogList) {
    const where = { schoolId: this.schoolId, ...(includeArchived ? {} : { archivedAt: null }) };
    const args = {
      where, ...pageWindow(page), orderBy: [{ name: "asc" as const }, { id: "asc" as const }], select: fields,
    };
    if (this.kind === "classes") {
      return { records: await this.db.academicClass.findMany({ ...args, select: classFields }), total: await this.db.academicClass.count({ where }) };
    }
    return { records: await this.db.academicSubject.findMany(args), total: await this.db.academicSubject.count({ where }) };
  }
}
