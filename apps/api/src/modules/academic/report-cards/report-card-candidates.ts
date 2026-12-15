import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { requireAcademicRecord } from "../academic-transaction.js";
import { assessmentDefinitionSchema, gradingDefinitionSchema, academicScoresSchema } from "../grading/academic-grading.schema.js";
import { reviewVersion } from "../results/academic-report-state.js";
import { cardSettingsSchema, cardSnapshotSchema, defaultCardSettings, type CardClass, type CardSnapshot } from "./report-card.schema.js";

export const cardStudentFields = { firstName: true, middleName: true, lastName: true, admissionNumber: true } as const;
export const cardOrder = [{ student: { lastName: "asc" as const } }, { student: { firstName: "asc" as const } }, { id: "asc" as const }];

export async function readCardSettings(db: TenantTransaction, schoolId: string) {
  const record = await db.academicReportCardSettings.findUnique({ where: { schoolId }, select: { definition: true, logoId: true } });
  return { ...(record ? cardSettingsSchema.parse(record.definition) : defaultCardSettings), logoId: record?.logoId ?? null };
}

export async function loadCardCandidates(db: TenantTransaction, schoolId: string, { termId, classId }: CardClass) {
  const scope = { schoolId, termId, classId };
  const [school, term, classroom, settings, enrollments, offerings, existingCohort, formerEnrollments] = await Promise.all([
    db.school.findUnique({ where: { id: schoolId }, select: { name: true, timezone: true } }),
    db.academicTerm.findUnique({ where: { schoolId_id: { schoolId, id: termId } }, select: {
      name: true, status: true, session: { select: { name: true } },
    } }),
    db.academicClass.findUnique({ where: { schoolId_id: { schoolId, id: classId } }, select: { name: true } }),
    readCardSettings(db, schoolId),
    db.academicEnrollment.findMany({ where: scope, orderBy: cardOrder, select: {
      id: true, endedAt: true, student: { select: cardStudentFields },
      reportCardComments: { select: { teacher: true, principal: true } },
      reportCards: { orderBy: { version: "desc" }, take: 1, select: {
        version: true, issuedAt: true, fingerprint: true,
      } },
      offeringExclusions: { select: { offeringId: true } },
      results: { select: {
        id: true, offeringId: true, publications: { take: 1, orderBy: { version: "desc" }, select: {
          version: true, totalHundredths: true, grade: true, scores: true,
        } },
      } },
    } }),
    db.academicSubjectOffering.findMany({ where: scope, orderBy: [{ subject: { name: "asc" } }, { id: "asc" }], select: {
      id: true, optional: true, subject: { select: { name: true } },
      pinnedGrading: { select: {
        assessment: { select: { definition: true } },
        grading: { select: { id: true, name: true, definition: true } },
      } },
    } }),
    db.academicReportCardCohort.findUnique({ where: { schoolId_termId_classId: scope }, select: { enrollmentIds: true } }),
    db.academicEnrollment.findMany({ where: { ...scope, endedAt: { not: null }, reportCards: { some: {} } }, select: {
      id: true, reportCards: { orderBy: { version: "desc" }, take: 1, select: { snapshot: true } },
    } }),
  ]);
  const period = requireAcademicRecord(term);
  const schoolLabel = requireAcademicRecord(school);
  const className = requireAcademicRecord(classroom).name;
  const rules = offerings.map((offering) => ({
    ...offering,
    assessment: offering.pinnedGrading && assessmentDefinitionSchema.parse(offering.pinnedGrading.assessment.definition),
    grading: offering.pinnedGrading && {
      id: offering.pinnedGrading.grading.id, name: offering.pinnedGrading.grading.name,
      ...gradingDefinitionSchema.parse(offering.pinnedGrading.grading.definition),
    },
  }));
  const formerCards = new Map(formerEnrollments.map(({ id, reportCards: [card] }) => [id, cardSnapshotSchema.parse(card?.snapshot)]));

  const base = enrollments.map((enrollment) => {
    const { id: enrollmentId, student, endedAt, reportCards: [current] } = enrollment;
    // An ended enrollment keeps its issued subjects and any other subjects already published for that placement.
    const previousCard = formerCards.get(enrollmentId);
    const issuedSubjects = previousCard && new Map(previousCard.subjects.map(({ resultId, name }) => [resultId, name]));
    const exclusions = new Set(enrollment.offeringExclusions.map(({ offeringId }) => offeringId));
    const results = new Map(enrollment.results.map((result) => [result.offeringId, result]));
    const missingSubjects: string[] = [];
    const subjects: CardSnapshot["subjects"] = [];
    for (const offering of rules) {
      const name = offering.subject.name;
      const result = results.get(offering.id);
      const official = result?.publications[0];
      const wasIssued = result && issuedSubjects?.delete(result.id);
      if (!wasIssued && ((offering.optional && exclusions.has(offering.id)) || (issuedSubjects && !official))) continue;
      if (!result || !official || !offering.assessment || !offering.grading) {
        missingSubjects.push(name);
        continue;
      }
      const scores = new Map(academicScoresSchema.parse(official.scores).map(({ componentKey, score }) => [componentKey, score]));
      subjects.push({
        resultId: result.id, version: official.version, name, grade: official.grade, totalHundredths: official.totalHundredths,
        grading: offering.grading, components: offering.assessment.components.map(({ key, name: label, maximum }) =>
          ({ name: label, maximum, score: scores.get(key) ?? null })),
      });
    }
    if (issuedSubjects) missingSubjects.push(...issuedSubjects.values());
    const comments = enrollment.reportCardComments ?? { teacher: "", principal: "" };
    const snapshot: CardSnapshot | null = !missingSubjects.length && subjects.length ? {
      templateVersion: 1,
      school: { ...schoolLabel, address: settings.address, contact: settings.contact, logoId: settings.logoId },
      student: enrollment.student, classroom: className, term: period.name, session: period.session.name, subjects,
      averageHundredths: Math.round(subjects.reduce((sum, subject) => sum + subject.totalHundredths, 0) / subjects.length),
      position: null,
      comments: { teacher: settings.showTeacherComment ? comments.teacher : null, principal: settings.showPrincipalComment ? comments.principal : null },
      signatories: [settings.teacherSignatory, settings.principalSignatory].filter(({ name, title, signatureLine }) => name || title || signatureLine),
    } : null;
    return { enrollmentId, student, endedAt, current: current ?? null, comments, missingSubjects, snapshot };
  });

  // A previously ranked cohort remains a unit even after its placements end.
  const cohort = existingCohort?.enrollmentIds ?? (settings.showPosition && period.status === "ACTIVE" ?
    base.filter(({ endedAt }) => !endedAt).map(({ enrollmentId }) => enrollmentId) : []);
  const cohortMembers = new Set(cohort);
  const ranked = base.filter(({ enrollmentId, snapshot }) => cohortMembers.has(enrollmentId) && snapshot !== null)
    .sort((a, b) => b.snapshot!.averageHundredths - a.snapshot!.averageHundredths);
  const cohortReady = cohort.length === ranked.length;
  const positions = new Map<string, { rank: number; size: number }>();
  if (cohortReady) {
    let rank = 0;
    for (const [index, row] of ranked.entries()) {
      if (ranked[index - 1]?.snapshot?.averageHundredths !== row.snapshot?.averageHundredths) rank = index + 1;
      positions.set(row.enrollmentId, { rank, size: cohort.length });
    }
  }

  const rows = base.map((row) => {
    const snapshot = row.snapshot && { ...row.snapshot, position: positions.get(row.enrollmentId) ?? null };
    return { ...row, snapshot, ranked: cohortMembers.has(row.enrollmentId),
      preview: snapshot ? reviewVersion(snapshot) : null };
  });
  const cohortVersion = cohortReady && cohort.length ?
    reviewVersion(rows.filter(({ ranked: member }) => member).map(({ enrollmentId, preview }) => [enrollmentId, preview])) : null;
  const batchPreview = reviewVersion([cohortReady, cohort, rows.map(({ enrollmentId, preview }) => [enrollmentId, preview])]);
  return { className, term: period.name, rows, cohort, cohortReady, cohortVersion, batchPreview, established: existingCohort !== null };
}
