import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { pageWindow, type AcademicArchiveList } from "../academic.schema.js";
import type { StudentProfileInput, StudentProfileUpdate } from "./academic-student.schema.js";

const profileFields = { id: true, admissionNumber: true, firstName: true, lastName: true, userId: true, archivedAt: true } as const;

export class AcademicStudentRepository {
  constructor(private readonly db: TenantTransaction, private readonly schoolId: string) {}

  student(id: string) {
    return this.db.academicStudent.findUnique({
      where: { schoolId_id: { schoolId: this.schoolId, id } }, select: profileFields,
    });
  }

  async lockStudent(id: string) {
    await this.db.$queryRaw`
      SELECT id FROM public.academic_students
      WHERE school_id = ${this.schoolId}::uuid AND id = ${id}::uuid FOR UPDATE
    `;
    return this.student(id);
  }

  currentPlacement(id: string) {
    return this.db.academicEnrollment.findFirst({
      where: { schoolId: this.schoolId, studentId: id, endedAt: null, term: { status: { in: ["DRAFT", "ACTIVE"] } } },
      select: { id: true },
    });
  }

  archive(id: string, archivedAt: Date) {
    return this.db.academicStudent.update({
      where: { schoolId_id: { schoolId: this.schoolId, id } }, data: { archivedAt }, select: profileFields,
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

  async list({ includeArchived, ...page }: AcademicArchiveList) {
    const where = { schoolId: this.schoolId, ...(includeArchived ? {} : { archivedAt: null }) };
    const records = await this.db.academicStudent.findMany({
      where, ...pageWindow(page), orderBy: [{ lastName: "asc" }, { firstName: "asc" }, { id: "asc" }], select: profileFields,
    });
    return { records, total: await this.db.academicStudent.count({ where }) };
  }
}
