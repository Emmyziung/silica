import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { pageWindow, type AcademicPage } from "../academic.schema.js";
import type { GradingConfigurationInput, GradingOffering } from "./academic-grading.schema.js";
import { schemeFields } from "./academic-scheme.repository.js";

const configurationFields = { id: true, classId: true, subjectId: true, assessmentSchemeId: true, gradingSchemeId: true } as const;

export class AcademicGradingRepository {
  constructor(private readonly db: TenantTransaction, private readonly schoolId: string, private readonly termId: string) {}

  offering({ classId, subjectId }: GradingOffering) {
    return this.db.academicSubjectOffering.findFirst({
      where: { schoolId: this.schoolId, termId: this.termId, classId, subjectId }, select: { id: true },
    });
  }

  pinned(offeringId: string) {
    return this.db.academicOfferingGrading.findFirst({
      where: { schoolId: this.schoolId, termId: this.termId, offeringId },
      select: { assessmentSource: true, gradingSource: true, assessment: { select: schemeFields }, grading: { select: schemeFields } },
    });
  }

  configuration({ classId, subjectId }: Pick<GradingConfigurationInput, "classId" | "subjectId">) {
    return this.db.academicTermGrading.findFirst({
      where: { schoolId: this.schoolId, termId: this.termId, classId, subjectId }, select: configurationFields,
    });
  }

  async configure({ classId, subjectId, assessmentSchemeId, gradingSchemeId }: GradingConfigurationInput, currentId?: string) {
    const scope = { schoolId: this.schoolId, termId: this.termId, classId, subjectId };
    if (!assessmentSchemeId && !gradingSchemeId) {
      await this.db.academicTermGrading.deleteMany({ where: scope });
      return null;
    }
    const values = { assessmentSchemeId, gradingSchemeId };
    if (!currentId) return this.db.academicTermGrading.create({ data: { ...scope, ...values }, select: configurationFields });
    return this.db.academicTermGrading.update({
      where: { id: currentId, schoolId: this.schoolId }, data: values, select: configurationFields,
    });
  }

  async list(page: AcademicPage) {
    const where = { schoolId: this.schoolId, termId: this.termId };
    const records = await this.db.academicTermGrading.findMany({
      where, ...pageWindow(page), orderBy: [{ classId: "asc" }, { subjectId: "asc" }, { id: "asc" }], select: configurationFields,
    });
    return { records, total: await this.db.academicTermGrading.count({ where }) };
  }

  candidates({ classId, subjectId }: GradingOffering) {
    return this.db.academicTermGrading.findMany({
      where: { schoolId: this.schoolId, termId: this.termId, OR: [
        { classId, subjectId }, { classId: null, subjectId }, { classId, subjectId: null }, { classId: null, subjectId: null },
      ] },
      select: { classId: true, subjectId: true, assessment: { select: schemeFields }, grading: { select: schemeFields } },
    });
  }
}
