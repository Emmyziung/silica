import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { pageWindow } from "../academic.schema.js";
import type { AcademicAssignmentList } from "./academic-assignment.schema.js";

const assignmentFields = {
  id: true, termId: true, classId: true, staffId: true, subjectOfferingId: true,
  startedAt: true, startedById: true, endedAt: true, endedById: true,
} as const;

const offeringFields = { id: true, termId: true, classId: true, subjectId: true, optional: true } as const;

interface NewAssignment {
  classId: string;
  staffId: string;
  startedById: string;
  subjectOfferingId?: string | null;
  startedAt?: Date;
}

export class AcademicAssignmentRepository {
  constructor(
    private readonly db: TenantTransaction,
    private readonly schoolId: string,
    private readonly termId: string,
  ) {}

  createOffering(classId: string, subjectId: string) {
    return this.db.academicSubjectOffering.create({
      data: { schoolId: this.schoolId, termId: this.termId, classId, subjectId }, select: offeringFields,
    });
  }

  assignment(id: string) {
    return this.db.academicTeachingAssignment.findFirst({
      where: { schoolId: this.schoolId, termId: this.termId, id }, select: assignmentFields,
    });
  }

  createAssignment(data: NewAssignment) {
    return this.db.academicTeachingAssignment.create({
      data: { ...data, schoolId: this.schoolId, termId: this.termId }, select: assignmentFields,
    });
  }

  endAssignment(id: string, endedAt: Date, endedById: string) {
    return this.db.academicTeachingAssignment.update({
      where: { schoolId_id: { schoolId: this.schoolId, id } },
      data: { endedAt, endedById }, select: assignmentFields,
    });
  }

  async listAssignments({ classId, ...page }: AcademicAssignmentList) {
    const where = { schoolId: this.schoolId, termId: this.termId, ...(classId ? { classId } : {}) };
    const records = await this.db.academicTeachingAssignment.findMany({
      where, ...pageWindow(page), orderBy: [{ startedAt: "desc" }, { id: "asc" }], select: assignmentFields,
    });
    return { records, total: await this.db.academicTeachingAssignment.count({ where }) };
  }

  async listOfferings({ classId, ...page }: AcademicAssignmentList) {
    const where = { schoolId: this.schoolId, termId: this.termId, ...(classId ? { classId } : {}) };
    const records = await this.db.academicSubjectOffering.findMany({
      where, ...pageWindow(page), orderBy: [{ classId: "asc" }, { id: "asc" }], select: offeringFields,
    });
    return { records, total: await this.db.academicSubjectOffering.count({ where }) };
  }
}
