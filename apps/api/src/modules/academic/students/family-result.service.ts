import type { Prisma } from "../../../generated/prisma/client.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ForbiddenError } from "../../../shared/errors/http-errors.js";
import { requireAcademicRecord } from "../academic-transaction.js";
import { academicScoresSchema, assessmentDefinitionSchema } from "../grading/academic-grading.schema.js";
import { cardStudentFields } from "../report-cards/report-card-candidates.js";
import { cardSnapshotSchema } from "../report-cards/report-card.schema.js";
import type { ResultActor } from "../results/academic-result-context.js";

export function familyStudentWhere(actor: ResultActor, studentId?: string): Prisma.AcademicStudentWhereInput {
  if (actor.role === "STUDENT" && studentId === undefined) return { schoolId: actor.schoolId, userId: actor.userId };
  if (actor.role === "GUARDIAN" && studentId) return { schoolId: actor.schoolId, id: studentId,
    guardianLink: { guardianUserId: actor.userId } };
  throw new ForbiddenError();
}

const hasPublication = { publications: { some: {} } } as const;
const hasIssuedResult = { OR: [{ reportCards: { some: {} } }, { results: { some: hasPublication } }] };

export function readFamilyResults(actor: ResultActor, studentId?: string, termId?: string) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const student = await db.academicStudent.findFirst({ where: familyStudentWhere(actor, studentId), select: {
      id: true, ...cardStudentFields,
      enrollments: { where: hasIssuedResult, orderBy: [{ term: { startsOn: "desc" } }, { termId: "asc" }],
        select: { term: { select: { id: true, name: true, session: { select: { id: true, name: true } } } } } },
    } });
    if (!student && actor.role === "STUDENT" && !termId) return null;
    const { enrollments, ...profile } = requireAcademicRecord(student);
    const terms = Array.from(new Map(enrollments.map(({ term }) => [term.id, term])).values());
    const selected = termId ?? terms[0]?.id ?? null;
    if (selected && !terms.some(({ id }) => id === selected)) requireAcademicRecord(null);

    const placements = selected ? await db.academicEnrollment.findMany({
      where: { schoolId: actor.schoolId, studentId: profile.id, termId: selected, ...hasIssuedResult },
      orderBy: [{ startedAt: "desc" }, { id: "asc" }],
      select: {
        id: true, endedAt: true, classroom: { select: { name: true } },
        reportCards: { orderBy: { version: "desc" }, select: { version: true, issuedAt: true } },
        results: { where: hasPublication, orderBy: [{ rules: { offering: { subject: { name: "asc" } } } }, { id: "asc" }],
          select: { id: true, rules: { select: {
            offering: { select: { subject: { select: { name: true } } } }, assessment: { select: { definition: true } },
          } }, publications: { orderBy: { version: "desc" },
            select: { version: true, publishedAt: true, scores: true, grade: true, totalHundredths: true } } },
        },
      },
    }) : [];
    return {
      student: profile, terms, selected,
      placements: await Promise.all(placements.map(async ({ id, endedAt, classroom, reportCards, results }) => {
        const latest = reportCards[0];
        const issued = latest && await db.academicReportCard.findUnique({
          where: { schoolId_enrollmentId_version: { schoolId: actor.schoolId, enrollmentId: id, version: latest.version } },
          select: { snapshot: true },
        });
        const official = new Map(results.map(({ id, publications }) => [id, publications[0]?.version]));
        const cardSubjects = issued ? cardSnapshotSchema.parse(issued.snapshot).subjects : [];
        return {
          id, endedAt, classroom: classroom.name, reportCards,
          marksUpdated: Boolean(issued) && (official.size !== cardSubjects.length ||
            cardSubjects.some(({ resultId, version }) => official.get(resultId) !== version)),
          results: results.map(({ id, rules, publications }) => {
            const { components } = assessmentDefinitionSchema.parse(rules.assessment.definition);
            return { id, subject: rules.offering.subject.name, versions: publications.map(({ scores, totalHundredths, ...version }) => {
              const values = new Map(academicScoresSchema.parse(scores).map(({ componentKey, score }) => [componentKey, score]));
              return { ...version, total: totalHundredths / 100,
                components: components.map(({ key, name, maximum }) => ({ name, maximum, score: values.get(key) ?? null })) };
            }) };
          }),
        };
      })),
    };
  }, "RepeatableRead");
}
