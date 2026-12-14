import { auditAcademicAction } from "../academic-audit.js";
import { requireAcademicRecord, requireActiveAcademicAdmin, writeAcademicRecord } from "../academic-transaction.js";
import { assessmentDefinitionSchema, academicScoresSchema } from "../grading/academic-grading.schema.js";
import type { ResultActor } from "../results/academic-result-context.js";
import { cardOrder, cardStudentFields } from "./report-card-candidates.js";
import type { CardClass } from "./report-card.schema.js";

const identityColumns = ["Admission number", "First name", "Middle name", "Last name", "Class", "Session", "Term"];
type ExportKind = "results" | "roster";
type ExportFormat = "csv" | "xlsx";

export function readCardExport(actor: ResultActor, scope: CardClass, kind: ExportKind, format: ExportFormat) {
  const { schoolId } = actor;
  return writeAcademicRecord(schoolId, async (db) => {
    await requireActiveAcademicAdmin(db, actor);
    const [classroom, period] = await Promise.all([
      db.academicClass.findUnique({ where: { schoolId_id: { schoolId, id: scope.classId } }, select: { name: true } }),
      db.academicTerm.findUnique({ where: { schoolId_id: { schoolId, id: scope.termId } },
        select: { name: true, session: { select: { name: true } } } }),
    ]);
    const className = requireAcademicRecord(classroom).name;
    const term = requireAcademicRecord(period);
    const identity = ({ admissionNumber, firstName, middleName, lastName }: {
      admissionNumber: string; firstName: string; middleName: string | null; lastName: string;
    }) =>
      [admissionNumber, firstName, middleName ?? "", lastName, className, term.session.name, term.name];
    const columns = kind === "roster" ? [...identityColumns, "Enrollment status"] :
      [...identityColumns, "Subject", "Component marks", "Total / 100", "Grade", "Publication version", "Published at (UTC)"];
    const where = { schoolId, ...scope };
    const rows = kind === "roster" ? (await db.academicEnrollment.findMany({ where, orderBy: cardOrder,
      select: { endedAt: true, endReason: true, student: { select: cardStudentFields } },
    })).map(({ student, endedAt, endReason }) => [...identity(student), endedAt ? (endReason === "TRANSFER" ? "Transferred" : "Withdrawn") : "Enrolled"]) :
      (await db.academicResult.findMany({ where: { ...where, publications: { some: {} } }, orderBy: [
        { enrollment: { student: { lastName: "asc" } } }, { enrollment: { student: { firstName: "asc" } } },
        { rules: { offering: { subject: { name: "asc" } } } }, { id: "asc" },
      ], select: {
        enrollment: { select: { student: { select: cardStudentFields } } },
        publications: { orderBy: { version: "desc" }, take: 1,
          select: { totalHundredths: true, grade: true, version: true, publishedAt: true, scores: true } },
        rules: { select: { offering: { select: { subject: { select: { name: true } } } }, assessment: { select: { definition: true } } } },
      } })).flatMap(({ enrollment: { student }, rules, publications: [official] }) => {
        if (!official) return [];
        const components = assessmentDefinitionSchema.parse(rules.assessment.definition).components;
        const scores = new Map(academicScoresSchema.parse(official.scores).map(({ componentKey, score }) => [componentKey, score]));
        const marks = components.map(({ name, key, maximum }) => `${name} ${scores.get(key) ?? "—"}/${maximum}`).join("; ");
        return [[...identity(student), rules.offering.subject.name, marks,
          official.totalHundredths / 100, official.grade, official.version, official.publishedAt.toISOString()]];
      });
    await auditAcademicAction(db, actor, "academic.report_card_data_exported", "CLASS", scope.classId,
      { termId: scope.termId, kind, format, count: rows.length });
    return { columns, rows };
  });
}
