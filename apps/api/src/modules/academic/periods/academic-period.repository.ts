import type { AcademicTermStatus } from "../../../generated/prisma/enums.js";
import type { Prisma } from "../../../generated/prisma/client.js";
import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { pageWindow, type AcademicPage } from "../academic.schema.js";
import type { AcademicTermList } from "./academic-period.schema.js";

const sessionFields = { id: true, name: true, startsOn: true, endsOn: true } as const;
const termFields = {
  ...sessionFields, academicSessionId: true, status: true, teacherEntryClosesAt: true, resultCorrectionsCloseAt: true,
} as const;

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

  activeTerm() {
    return this.db.academicTerm.findFirst({
      where: { schoolId: this.schoolId, status: "ACTIVE" }, select: termFields,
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

  updateTerm(id: string, data: PeriodValues | { status: AcademicTermStatus } |
    { teacherEntryClosesAt: Date } | { resultCorrectionsCloseAt: Date }) {
    return this.db.academicTerm.update({
      where: { schoolId_id: { schoolId: this.schoolId, id } }, data, select: termFields,
    });
  }

  private firstPublicationBlockers(termId: string): Prisma.AcademicResultWhereInput {
    return {
      schoolId: this.schoolId, termId,
      OR: [
        { status: { in: ["SUBMITTED", "APPROVED"] } },
        { status: "DRAFT", enrollment: { reportReview: { status: "REJECTED" } } },
      ],
      enrollment: { endedAt: null }, publications: { none: {} },
    };
  }

  pendingFirstPublication(termId: string) {
    return this.db.academicResult.findFirst({ where: this.firstPublicationBlockers(termId), select: { id: true } });
  }

  async listCloseBlockers(termId: string, page: AcademicPage) {
    const blocker = this.firstPublicationBlockers(termId);
    const where = { schoolId: this.schoolId, termId, results: { some: blocker } };
    const records = await this.db.academicEnrollment.findMany({
      where, ...pageWindow(page),
      orderBy: [{ student: { lastName: "asc" } }, { student: { firstName: "asc" } }, { id: "asc" }],
      select: {
        id: true, classroom: { select: { id: true, name: true } },
        student: { select: { id: true, firstName: true, middleName: true, lastName: true, admissionNumber: true } },
        results: { where: blocker, orderBy: { offeringId: "asc" }, select: {
          offeringId: true, status: true, rules: { select: { offering: { select: { subject: { select: { name: true } } } } } },
        } },
      },
    });
    return { records, total: await this.db.academicEnrollment.count({ where }) };
  }

  async nextTermCorrectionDeadline(endsOn: Date) {
    const [row] = await this.db.$queryRaw<{ milliseconds: number }[]>`
      SELECT (extract(epoch FROM timezone(s.timezone, (t.starts_on + 7)::timestamp)) * 1000)::double precision AS milliseconds
      FROM public.academic_terms t JOIN public.schools s ON s.id = t.school_id
      WHERE t.school_id = ${this.schoolId}::uuid AND t.starts_on > ${endsOn.toISOString().slice(0, 10)}::date
      ORDER BY t.starts_on, t.id LIMIT 1
    `;
    return row ? new Date(row.milliseconds) : null;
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
