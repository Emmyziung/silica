import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { auditAcademicAction, type AcademicAuditActor } from "../academic-audit.js";
import { academicScoresSchema, assessmentDefinitionSchema, markInHundredths, type AssessmentDefinition } from "../grading/academic-grading.schema.js";
import { AcademicGradingUnavailableError, resolveAcademicGrading } from "../grading/academic-grading.service.js";
import { AcademicResultRepository } from "./academic-result.repository.js";
import type { AcademicResultWrite } from "./academic-result.schema.js";
import { calculateDraftValues, changedAcademicScores } from "./academic-result-values.js";

interface ResultTransfer {
  subjectId: string;
  sourceResultId: string;
  destinationResultId: string | null;
  copiedComponents: string[];
  historyComponents: string[];
  reason?: "NO_OFFERING" | "NO_RULES" | "NO_MATCHING_MARKS";
}

function compatibleScores(
  scores: AcademicResultWrite["scores"], previous: AssessmentDefinition, destination: AssessmentDefinition,
) {
  const oldMaxima = new Map(previous.components.map(({ key, maximum }) => [key, markInHundredths(maximum)]));
  const newMaxima = new Map(destination.components.map(({ key, maximum }) => [key, markInHundredths(maximum)]));
  return scores.filter(({ componentKey }) => newMaxima.has(componentKey) && oldMaxima.get(componentKey) === newMaxima.get(componentKey));
}

export async function transferAcademicResults(
  db: TenantTransaction, actor: AcademicAuditActor, termId: string, previousEnrollmentId: string,
  destination: { id: string; classId: string; studentId: string },
): Promise<ResultTransfer[]> {
  const repository = new AcademicResultRepository(db, actor.schoolId, termId);
  const transfers: ResultTransfer[] = [];
  for (const source of await repository.previousResults(previousEnrollmentId)) {
    const { subjectId } = source.rules.offering;
    const scores = academicScoresSchema.parse(source.publications[0]?.scores ?? source.scores);
    const outcome: ResultTransfer = { subjectId, sourceResultId: source.id, destinationResultId: null,
      copiedComponents: [], historyComponents: scores.map(({ componentKey }) => componentKey) };
    transfers.push(outcome);
    if (scores.length === 0) {
      outcome.reason = "NO_MATCHING_MARKS";
      continue;
    }
    const offering = await repository.destinationOffering(destination.classId, subjectId);
    if (!offering) {
      outcome.reason = "NO_OFFERING";
      continue;
    }
    let rules: Awaited<ReturnType<typeof resolveAcademicGrading>>;
    try {
      rules = await resolveAcademicGrading(db, actor.schoolId, termId, offering);
    } catch (error) {
      if (!(error instanceof AcademicGradingUnavailableError)) throw error;
      outcome.reason = "NO_RULES";
      continue;
    }
    const copied = compatibleScores(scores, assessmentDefinitionSchema.parse(source.rules.assessment.definition), rules.assessment);
    if (!copied.length) {
      outcome.reason = "NO_MATCHING_MARKS";
      continue;
    }

    const values = calculateDraftValues(rules, copied);
    await repository.pinRules(destination.classId, rules);
    const draft = await repository.create(offering.id, destination, values);
    outcome.destinationResultId = draft.id;
    outcome.copiedComponents = copied.map(({ componentKey }) => componentKey);
    outcome.historyComponents = outcome.historyComponents.filter((key) => !outcome.copiedComponents.includes(key));
    await auditAcademicAction(db, actor, "academic.result_transferred", "RESULT", draft.id, {
      termId, offeringId: offering.id, enrollmentId: destination.id, studentId: destination.studentId,
      previousEnrollmentId, sourceResultId: source.id, before: null, after: { status: draft.status, revision: draft.revision },
      marks: changedAcademicScores([], copied),
    });
  }
  return transfers;
}
