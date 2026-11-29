import { Prisma } from "../../../generated/prisma/client.js";
import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { pageWindow, type AcademicPage } from "../academic.schema.js";
import type { AcademicSchemeInput } from "./academic-grading.schema.js";

export type SchemeKind = "assessment" | "grading";

export type SchemeRecord = { id: string; name: string; definition: Prisma.JsonValue; publishedAt: Date | null; createdAt: Date };

export const schemeFields = { id: true, name: true, definition: true, publishedAt: true, createdAt: true } as const;

export class AcademicSchemeRepository {
  constructor(private readonly db: TenantTransaction, private readonly schoolId: string, private readonly kind: SchemeKind) {}

  scheme(id: string) {
    const args = { where: { schoolId_id: { schoolId: this.schoolId, id } }, select: schemeFields };
    return this.kind === "assessment" ? this.db.academicAssessmentScheme.findUnique(args) : this.db.academicGradingScheme.findUnique(args);
  }

  async lockScheme(id: string) {
    const table = this.kind === "assessment"
      ? Prisma.sql`public.academic_assessment_schemes` : Prisma.sql`public.academic_grading_schemes`;
    await this.db.$queryRaw`SELECT id FROM ${table} WHERE school_id = ${this.schoolId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    return this.scheme(id);
  }

  create({ name, ...definition }: AcademicSchemeInput) {
    const args = { data: { schoolId: this.schoolId, name, definition }, select: schemeFields };
    return this.kind === "assessment" ? this.db.academicAssessmentScheme.create(args) : this.db.academicGradingScheme.create(args);
  }

  changeDraft(id: string, data: { name: string; definition: Prisma.InputJsonObject } | { publishedAt: Date }) {
    const args = { where: { schoolId: this.schoolId, id, publishedAt: null }, data };
    return this.kind === "assessment" ? this.db.academicAssessmentScheme.updateMany(args) : this.db.academicGradingScheme.updateMany(args);
  }

  async list(page: AcademicPage) {
    const where = { schoolId: this.schoolId };
    const args = { where, ...pageWindow(page), orderBy: [{ createdAt: "desc" as const }, { id: "asc" as const }], select: schemeFields };
    if (this.kind === "assessment") {
      return { records: await this.db.academicAssessmentScheme.findMany(args), total: await this.db.academicAssessmentScheme.count({ where }) };
    }
    return { records: await this.db.academicGradingScheme.findMany(args), total: await this.db.academicGradingScheme.count({ where }) };
  }
}
