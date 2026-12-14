import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import type { AcademicPage } from "../academic.schema.js";
import { requireAcademicRecord } from "../academic-transaction.js";
import { adminCanSeeReport, loadAcademicReports } from "../results/academic-report-state.js";
import { AcademicPeriodRepository } from "./academic-period.repository.js";

export function listAcademicTermCloseBlockers(schoolId: string, termId: string, page: AcademicPage) {
  return withTenantTransaction(schoolId, async (db) => {
    const repository = new AcademicPeriodRepository(db, schoolId);
    requireAcademicRecord(await repository.term(termId));
    const { records, total } = await repository.listCloseBlockers(termId, page);
    if (!records.length) return { records: [], total };
    const reports = await loadAcademicReports(db, schoolId, termId, {
      enrollmentIds: records.map(({ id }) => id), classIds: [...new Set(records.map(({ classroom }) => classroom.id))],
    });
    const byId = new Map(reports.map((report) => [report.enrollment.id, report]));
    return { total, records: records.map(({ id, classroom, student, results }) => {
      const report = byId.get(id);
      return {
        enrollmentId: id, classroom, student, reportVisible: Boolean(report && adminCanSeeReport(report)),
        subjects: results.map(({ offeringId, status, rules }) => ({
          offeringId, name: rules.offering.subject.name,
          nextAction: status === "DRAFT" ? "RETURNED" : report?.status === "APPROVED" ? "PUBLISH" :
            report?.status === "AWAITING_ADMIN" ? "REVIEW" : "WAIT_FOR_CLASS",
        })),
      };
    }) };
  }, "RepeatableRead");
}
