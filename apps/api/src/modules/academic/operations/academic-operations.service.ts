import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { AcademicCreditRepository } from "../credits/academic-credit.repository.js";
import type { ResultActor } from "../results/academic-result-context.js";
import { listAcademicReportQueue } from "../results/academic-report.service.js";
import { listAcademicCorrectionQueue } from "../results/academic-result-reads.js";

export async function readAcademicOperations(actor: ResultActor) {
  const { schoolId } = actor;
  const summary = await withTenantTransaction(schoolId, async (db) => {
    const term = await db.academicTerm.findFirst({ where: { schoolId, status: "ACTIVE" }, select: { id: true, name: true } });
    const { available } = await new AcademicCreditRepository(db, schoolId, term?.id ?? null).balance();
    if (!term) return { term, availableCredits: available, missingAllocations: 0,
      setup: { calendar: false, classSubjects: false, grading: false, teachers: false, enrollment: false } };

    const termId = term.id;
    const activeEnrollments = { schoolId, termId, endedAt: null };
    const enrolled = await db.academicEnrollment.count({ where: activeEnrollments });
    const missingAllocations = await db.academicEnrollment.count({
      where: { ...activeEnrollments, student: { creditActivations: { none: { schoolId, termId } } } },
    });
    const offerings = { schoolId, termId, subject: { archivedAt: null },
      classroom: { archivedAt: null, ...(enrolled > 0 ? { enrollments: { some: activeEnrollments } } : {}) } };
    const missingSubjects = enrolled > 0 ? await db.academicClass.count({ where: {
      schoolId, enrollments: { some: activeEnrollments },
      subjectOfferings: { none: { schoolId, termId, subject: { archivedAt: null } } },
    } }) : 0;
    const classSubjects = missingSubjects === 0 && await db.academicSubjectOffering.count({ where: offerings }) > 0;
    const teachers = classSubjects && await db.academicSubjectOffering.count({ where: { ...offerings,
      assignments: { none: { endedAt: null, staff: { user: { status: "ACTIVE", role: { in: ["TEACHER", "SCHOOL_ADMIN"] } } } } },
    } }) === 0;
    const grading = await db.academicTermGrading.count({ where: {
      schoolId, termId, classId: null, subjectId: null, assessmentSchemeId: { not: null }, gradingSchemeId: { not: null },
    } }) > 0;

    return { term, availableCredits: available, missingAllocations,
      setup: { calendar: true, classSubjects, grading, teachers, enrollment: enrolled > 0 } };
  }, "RepeatableRead");

  if (!summary.term) return { ...summary, pendingReviews: 0, openCorrections: 0, expiredCorrections: 0 };
  const page = { page: 1, pageSize: 1 };
  const termId = summary.term.id;
  const [pending, open, expired] = await Promise.all([
    listAcademicReportQueue(actor, termId, page, { reportStatus: "AWAITING_ADMIN" }),
    listAcademicCorrectionQueue(actor, termId, page, { correctionState: "OPEN" }),
    listAcademicCorrectionQueue(actor, termId, page, { correctionState: "EXPIRED" }),
  ]);
  return { ...summary, pendingReviews: pending.total, openCorrections: open.total, expiredCorrections: expired.total };
}
