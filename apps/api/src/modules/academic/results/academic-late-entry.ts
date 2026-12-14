import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ForbiddenError } from "../../../shared/errors/http-errors.js";
import { pageWindow, type AcademicPage } from "../academic.schema.js";
import { requireAcademicRecord } from "../academic-transaction.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import type { ResultActor } from "./academic-result-context.js";
import { resultClock } from "./academic-result-policy.js";
import { AcademicResultRepository } from "./academic-result.repository.js";

export function listLateEntryCandidates(actor: ResultActor, termId: string, offeringId: string, page: AcademicPage) {
  if (actor.role !== "SCHOOL_ADMIN") throw new ForbiddenError();
  const { schoolId } = actor;
  return withTenantTransaction(schoolId, async (db) => {
    const term = requireAcademicRecord(await new AcademicPeriodRepository(db, schoolId).term(termId));
    const offering = requireAcademicRecord(await new AcademicResultRepository(db, schoolId, termId).offering(offeringId));
    const now = await resultClock(db);
    if (term.status !== "ACTIVE" || !term.teacherEntryClosesAt || now < term.teacherEntryClosesAt) return { records: [], total: 0 };
    const where = {
      schoolId, termId, classId: offering.classId, endedAt: null,
      offeringExclusions: { none: { schoolId, offeringId } },
      resultCorrections: { none: { schoolId, offeringId, closedAt: null } },
      results: { none: { schoolId, offeringId, status: { not: "DRAFT" as const } } },
    };
    const rows = await db.academicEnrollment.findMany({
      where, ...pageWindow(page), orderBy: [{ student: { lastName: "asc" } }, { student: { firstName: "asc" } }, { id: "asc" }],
      select: { id: true, student: { select: {
        id: true, firstName: true, middleName: true, lastName: true, admissionNumber: true,
        creditActivations: { where: { schoolId, termId }, select: { studentId: true } },
      } }, results: { where: { schoolId, offeringId }, select: { id: true } } },
    });
    return { total: await db.academicEnrollment.count({ where }), records: rows.map(({ id, student, results }) => {
      const { creditActivations, ...profile } = student;
      return { enrollmentId: id, student: profile, hasDraft: results.length > 0, creditCovered: creditActivations.length > 0 };
    }) };
  }, "RepeatableRead");
}
