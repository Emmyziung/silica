import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { pageWindow, type AcademicPage } from "../academic.schema.js";
import type { StudentProfileInput, StudentProfileUpdate } from "./academic-student.schema.js";

const profileFields = { id: true, admissionNumber: true, firstName: true, lastName: true, userId: true } as const;

export class AcademicStudentRepository {
  constructor(private readonly db: TenantTransaction, private readonly schoolId: string) {}

  student(id: string) {
    return this.db.academicStudent.findUnique({
      where: { schoolId_id: { schoolId: this.schoolId, id } }, select: profileFields,
    });
  }

  create(data: StudentProfileInput) {
    return this.db.academicStudent.create({
      data: { ...data, schoolId: this.schoolId, userId: data.userId ?? null }, select: profileFields,
    });
  }

  update(id: string, { admissionNumber, firstName, lastName, userId }: StudentProfileUpdate) {
    return this.db.academicStudent.update({
      where: { schoolId_id: { schoolId: this.schoolId, id } },
      data: {
        ...(admissionNumber === undefined ? {} : { admissionNumber }),
        ...(firstName === undefined ? {} : { firstName }),
        ...(lastName === undefined ? {} : { lastName }),
        ...(userId === undefined ? {} : { userId }),
      },
      select: profileFields,
    });
  }

  async list(page: AcademicPage) {
    const where = { schoolId: this.schoolId };
    const records = await this.db.academicStudent.findMany({
      where, ...pageWindow(page), orderBy: [{ lastName: "asc" }, { firstName: "asc" }, { id: "asc" }], select: profileFields,
    });
    return { records, total: await this.db.academicStudent.count({ where }) };
  }
}
