import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { pageWindow, type AcademicPage } from "../academic.schema.js";
import type { AcademicCreditGrantInput } from "./academic-credit.schema.js";

const grantFields = { id: true, schoolId: true, termId: true, paymentReference: true, quantity: true, createdAt: true } as const;

export class AcademicCreditRepository {
  constructor(private readonly db: TenantTransaction, private readonly schoolId: string, private readonly termId: string | null = null) {}

  private get term(): string {
    if (this.termId === null) throw new Error("Student credit allocations require a term.");
    return this.termId;
  }

  async lockBudget() {
    await this.db.$executeRaw`SELECT pg_advisory_xact_lock(
      hashtextextended('silica:academic-credit:' || ${this.schoolId}::uuid::text, 0)
    )`;
  }

  grant(paymentReference: string) {
    return this.db.academicCreditGrant.findFirst({
      where: { schoolId: this.schoolId, paymentReference }, select: grantFields,
    });
  }

  recordGrant({ paymentReference, quantity }: AcademicCreditGrantInput) {
    return this.db.academicCreditGrant.create({
      data: { paymentReference, quantity, schoolId: this.schoolId, termId: this.termId }, select: grantFields,
    });
  }

  async balance() {
    const [row] = await this.db.$queryRaw<{ purchased: bigint; activated: bigint; used: bigint; reserved: bigint }[]>`
      SELECT (SELECT coalesce(sum(quantity), 0) FROM public.academic_credit_grants
        WHERE school_id = ${this.schoolId}::uuid) AS purchased,
        count(*) FILTER (WHERE ${this.termId}::uuid IS NULL OR term_id = ${this.termId}::uuid) AS activated,
        count(used_at) FILTER (WHERE ${this.termId}::uuid IS NULL OR term_id = ${this.termId}::uuid) AS used,
        count(*) AS reserved
      FROM public.academic_credit_activations WHERE school_id = ${this.schoolId}::uuid
    `;
    if (!row) throw new Error("The academic credit balance could not be loaded.");
    const { purchased, activated, used } = { purchased: Number(row.purchased), activated: Number(row.activated), used: Number(row.used) };
    return { purchased, activated, used, available: purchased - Number(row.reserved) };
  }

  async listGrants(page: AcademicPage, reference?: string) {
    const where = { schoolId: this.schoolId, ...(this.termId ? { termId: this.termId } : {}),
      ...(reference ? { paymentReference: reference } : {}) };
    const records = await this.db.academicCreditGrant.findMany({ where, ...pageWindow(page), select: grantFields,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
    return { records, total: await this.db.academicCreditGrant.count({ where }) };
  }

  async listActivations(page: AcademicPage) {
    const where = { schoolId: this.schoolId, termId: this.term };
    const records = await this.db.academicCreditActivation.findMany({
      where, ...pageWindow(page), orderBy: { studentId: "asc" }, select: { studentId: true, createdAt: true, usedAt: true },
    });
    return { records, total: await this.db.academicCreditActivation.count({ where }) };
  }

  activation(studentId: string) {
    return this.db.academicCreditActivation.findUnique({
      where: { schoolId_termId_studentId: { schoolId: this.schoolId, termId: this.term, studentId } },
      select: { studentId: true, createdAt: true, usedAt: true },
    });
  }

  activeEnrollment(studentId: string) {
    return this.db.academicEnrollment.findFirst({
      where: { schoolId: this.schoolId, termId: this.term, studentId, endedAt: null }, select: { id: true },
    });
  }

  activate(studentId: string) {
    return this.db.academicCreditActivation.create({
      data: { schoolId: this.schoolId, termId: this.term, studentId }, select: { studentId: true, createdAt: true, usedAt: true },
    });
  }

  releaseUnused(studentId: string) {
    return this.db.academicCreditActivation.deleteMany({
      where: { schoolId: this.schoolId, termId: this.term, studentId, usedAt: null },
    });
  }

  markUsed(studentId: string) {
    return this.db.$executeRaw`UPDATE public.academic_credit_activations SET used_at = greatest(created_at, CURRENT_TIMESTAMP)
      WHERE school_id = ${this.schoolId}::uuid AND term_id = ${this.term}::uuid AND student_id = ${studentId}::uuid AND used_at IS NULL`;
  }
}
