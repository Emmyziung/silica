import type { AcademicEnrollmentEndReason } from "../../../generated/prisma/enums.js";
import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { pageWindow } from "../academic.schema.js";
import type { EnrollmentInput, EnrollmentList } from "./academic-enrollment.schema.js";

const fields = {
  id: true, termId: true, classId: true, studentId: true,
  startedAt: true, startedById: true, endedAt: true, endedById: true, endReason: true,
} as const;

export class AcademicEnrollmentRepository {
  constructor(
    private readonly db: TenantTransaction,
    private readonly schoolId: string,
    private readonly termId: string,
  ) {}

  enrollment(id: string) {
    return this.db.academicEnrollment.findFirst({
      where: { schoolId: this.schoolId, termId: this.termId, id }, select: fields,
    });
  }

  create(data: EnrollmentInput & { startedById: string; startedAt?: Date }) {
    return this.db.academicEnrollment.create({
      data: { ...data, schoolId: this.schoolId, termId: this.termId }, select: fields,
    });
  }

  end(id: string, endedAt: Date, endedById: string, endReason: AcademicEnrollmentEndReason) {
    return this.db.academicEnrollment.update({
      where: { schoolId_id: { schoolId: this.schoolId, id } }, data: { endedAt, endedById, endReason }, select: fields,
    });
  }

  async list({ classId, studentId, ...page }: EnrollmentList) {
    const where = { schoolId: this.schoolId, termId: this.termId,
      ...(classId ? { classId } : {}), ...(studentId ? { studentId } : {}) };
    const records = await this.db.academicEnrollment.findMany({
      where, ...pageWindow(page), orderBy: [{ startedAt: "desc" }, { id: "asc" }], select: fields,
    });
    return { records, total: await this.db.academicEnrollment.count({ where }) };
  }
}
