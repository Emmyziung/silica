import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { pageWindow, type AcademicPage } from "../academic.schema.js";
import type { AcademicStaffInput } from "./academic-staff.schema.js";

const fields = { id: true, userId: true, displayName: true } as const;

export class AcademicStaffRepository {
  constructor(private readonly db: TenantTransaction, private readonly schoolId: string) {}

  async lockAccount(id: string) {
    await this.db.$queryRaw`
      SELECT id FROM public.users
       WHERE school_id = ${this.schoolId}::uuid AND id = ${id}::uuid FOR SHARE
    `;
    return this.db.user.findFirst({ where: { schoolId: this.schoolId, id }, select: { role: true, status: true } });
  }

  staff(id: string) {
    return this.db.academicStaff.findUnique({
      where: { schoolId_id: { schoolId: this.schoolId, id } }, select: fields,
    });
  }

  create(data: AcademicStaffInput) {
    return this.db.academicStaff.create({ data: { ...data, schoolId: this.schoolId }, select: fields });
  }

  rename(id: string, displayName: string) {
    return this.db.academicStaff.update({
      where: { schoolId_id: { schoolId: this.schoolId, id } }, data: { displayName }, select: fields,
    });
  }

  async list(page: AcademicPage) {
    const where = { schoolId: this.schoolId };
    const records = await this.db.academicStaff.findMany({
      where, ...pageWindow(page), orderBy: [{ displayName: "asc" }, { id: "asc" }], select: fields,
    });
    return { records, total: await this.db.academicStaff.count({ where }) };
  }
}
