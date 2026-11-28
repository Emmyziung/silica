import type { AcademicTermStatus } from "../../../generated/prisma/enums.js";
import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { pageWindow, type AcademicPage } from "../academic.schema.js";
import type { AcademicTermList } from "./academic-period.schema.js";

const sessionFields = { id: true, name: true, startsOn: true, endsOn: true } as const;
const termFields = { ...sessionFields, academicSessionId: true, status: true } as const;

interface PeriodValues {
  name: string;
  startsOn: Date;
  endsOn: Date;
}

export class AcademicPeriodRepository {
  constructor(private readonly db: TenantTransaction, private readonly schoolId: string) {}

  session(id: string) {
    return this.db.academicSession.findUnique({
      where: { schoolId_id: { schoolId: this.schoolId, id } }, select: sessionFields,
    });
  }

  term(id: string) {
    return this.db.academicTerm.findUnique({
      where: { schoolId_id: { schoolId: this.schoolId, id } }, select: termFields,
    });
  }

  async lockSession(id: string) {
    await this.db.$queryRaw`
      SELECT id FROM public.academic_sessions
       WHERE school_id = ${this.schoolId}::uuid AND id = ${id}::uuid FOR UPDATE
    `;
    return this.session(id);
  }

  async lockTerm(id: string) {
    await this.db.$queryRaw`
      SELECT id FROM public.academic_terms
       WHERE school_id = ${this.schoolId}::uuid AND id = ${id}::uuid FOR UPDATE
    `;
    return this.term(id);
  }

  createSession(data: PeriodValues) {
    return this.db.academicSession.create({ data: { ...data, schoolId: this.schoolId }, select: sessionFields });
  }

  updateSession(id: string, data: PeriodValues) {
    return this.db.academicSession.update({
      where: { schoolId_id: { schoolId: this.schoolId, id } }, data, select: sessionFields,
    });
  }

  createTerm(academicSessionId: string, data: PeriodValues) {
    return this.db.academicTerm.create({
      data: { ...data, academicSessionId, schoolId: this.schoolId }, select: termFields,
    });
  }

  updateTerm(id: string, data: PeriodValues | { status: AcademicTermStatus }) {
    return this.db.academicTerm.update({
      where: { schoolId_id: { schoolId: this.schoolId, id } }, data, select: termFields,
    });
  }

  termOutsideSession(academicSessionId: string, { startsOn, endsOn }: PeriodValues) {
    return this.db.academicTerm.findFirst({
      where: { schoolId: this.schoolId, academicSessionId, OR: [
        { startsOn: { lt: startsOn } }, { endsOn: { gt: endsOn } },
      ] },
      select: { id: true },
    });
  }

  async listSessions(page: AcademicPage) {
    const where = { schoolId: this.schoolId };
    const records = await this.db.academicSession.findMany({
      where, ...pageWindow(page), orderBy: [{ startsOn: "desc" }, { id: "asc" }], select: sessionFields,
    });
    return { records, total: await this.db.academicSession.count({ where }) };
  }

  async listTerms({ academicSessionId, ...page }: AcademicTermList) {
    const where = { schoolId: this.schoolId, ...(academicSessionId ? { academicSessionId } : {}) };
    const records = await this.db.academicTerm.findMany({
      where, ...pageWindow(page), orderBy: [{ startsOn: "asc" }, { id: "asc" }], select: termFields,
    });
    return { records, total: await this.db.academicTerm.count({ where }) };
  }
}
