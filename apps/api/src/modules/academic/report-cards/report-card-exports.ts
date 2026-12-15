import { auditAcademicAction } from "../academic-audit.js";
import { requireAcademicRecord, requireActiveAcademicAdmin, writeAcademicRecord } from "../academic-transaction.js";
import { assessmentDefinitionSchema, academicScoresSchema } from "../grading/academic-grading.schema.js";
import type { ResultActor } from "../results/academic-result-context.js";
import { cardOrder, cardStudentFields } from "./report-card-candidates.js";
import type { CardClass } from "./report-card.schema.js";

const identityColumns = ["Admission number", "First name", "Middle name", "Last name", "Class", "Session", "Term"];
const exportPageSize = 100;
type ExportKind = "results" | "roster";
type ExportFormat = "csv" | "xlsx";
type ExportPaging = { cursor?: string | undefined; asOf?: Date | undefined };

export function readCardExport(actor: ResultActor, scope: CardClass, kind: ExportKind, format: ExportFormat, paging?: ExportPaging) {
  const { schoolId } = actor;
  return writeAcademicRecord(schoolId, async (db) => {
    await requireActiveAcademicAdmin(db, actor);
    const classroom = await db.academicClass.findUnique({ where: { schoolId_id: { schoolId, id: scope.classId } }, select: { name: true } });
    const period = await db.academicTerm.findUnique({ where: { schoolId_id: { schoolId, id: scope.termId } },
      select: { name: true, session: { select: { name: true } } } });
    const className = requireAcademicRecord(classroom).name;
    const term = requireAcademicRecord(period);
    const identity = ({ admissionNumber, firstName, middleName, lastName }: {
      admissionNumber: string; firstName: string; middleName: string | null; lastName: string;
    }) => [admissionNumber, firstName, middleName ?? "", lastName, className, term.session.name, term.name];
    const columns = kind === "roster" ? [...identityColumns, "Enrollment status"] :
      [...identityColumns, "Subject", "Component marks", "Total / 100", "Grade", "Publication version", "Published at (UTC)"];
    const asOf = paging ? paging.asOf ?? new Date() : undefined;
    const scopeWhere = { schoolId, ...scope };
    const rosterWhere = { ...scopeWhere, ...(asOf ? { startedAt: { lte: asOf } } : {}) };
    const publicationWhere = asOf ? { publishedAt: { lte: asOf } } : {};
    const resultWhere = { ...scopeWhere, publications: { some: publicationWhere } };
    const window = paging ? { take: exportPageSize + 1, ...(paging.cursor ?
      { cursor: { schoolId_id: { schoolId, id: paging.cursor } }, skip: 1 } : {}) } : {};
    let data: { id: string; row: (string | number)[] }[];
    if (kind === "roster") {
      const enrollments = await db.academicEnrollment.findMany({ where: rosterWhere, orderBy: cardOrder, ...window,
        select: { id: true, endedAt: true, endReason: true, student: { select: cardStudentFields } },
      });
      data = enrollments.map(({ id, student, endedAt, endReason }) => ({
        id, row: [...identity(student), endedAt && (!asOf || endedAt <= asOf) ?
          (endReason === "TRANSFER" ? "Transferred" : "Withdrawn") : "Enrolled"],
      }));
    } else {
      const results = await db.academicResult.findMany({ where: resultWhere, ...window, orderBy: [
        { enrollment: { student: { lastName: "asc" } } }, { enrollment: { student: { firstName: "asc" } } },
        { rules: { offering: { subject: { name: "asc" } } } }, { id: "asc" },
      ], select: {
        id: true, enrollment: { select: { student: { select: cardStudentFields } } },
        publications: { where: publicationWhere, orderBy: { version: "desc" }, take: 1,
          select: { totalHundredths: true, grade: true, version: true, publishedAt: true, scores: true } },
        rules: { select: { offering: { select: { subject: { select: { name: true } } } }, assessment: { select: { definition: true } } } },
      } });
      data = results.flatMap(({ id, enrollment: { student }, rules, publications: [official] }) => {
        if (!official) return [];
        const components = assessmentDefinitionSchema.parse(rules.assessment.definition).components;
        const scores = new Map(academicScoresSchema.parse(official.scores).map(({ componentKey, score }) => [componentKey, score]));
        const marks = components.map(({ name, key, maximum }) => `${name} ${scores.get(key) ?? "—"}/${maximum}`).join("; ");
        return [{ id, row: [...identity(student), rules.offering.subject.name, marks,
          official.totalHundredths / 100, official.grade, official.version, official.publishedAt.toISOString()] }];
      });
    }
    const rows = (paging ? data.slice(0, exportPageSize) : data).map(({ row }) => row);
    if (!paging?.cursor) {
      const count = paging ? await (kind === "roster" ? db.academicEnrollment.count({ where: rosterWhere }) :
        db.academicResult.count({ where: resultWhere })) : rows.length;
      await auditAcademicAction(db, actor, "academic.report_card_data_exported", "CLASS", scope.classId,
        { termId: scope.termId, kind, format, count });
    }
    const nextCursor = paging && data.length > exportPageSize ? data[exportPageSize - 1]?.id ?? null : null;
    return { columns, rows, ...(paging ? { asOf, nextCursor } : {}) };
  });
}
