import { BadRequestError } from "../../../shared/errors/http-errors.js";
import { academicScoresSchema, markInHundredths } from "../grading/academic-grading.schema.js";
import type { resolveAcademicGrading } from "../grading/academic-grading.service.js";
import { calculateAcademicResult, InvalidAcademicScores } from "../grading/calculate-academic-result.js";
import type { AcademicResultRepository } from "./academic-result.repository.js";
import type { AcademicResultWrite } from "./academic-result.schema.js";

type ResultRecord = NonNullable<Awaited<ReturnType<AcademicResultRepository["result"]>>>;
type Scores = AcademicResultWrite["scores"];

export function academicResultView({ totalHundredths, scores, publications: [officialPublication], ...result }: ResultRecord) {
  return {
    ...result, scores: academicScoresSchema.parse(scores), officialPublication: officialPublication ?? null,
    calculationStatus: totalHundredths === null ? "INCOMPLETE" : "COMPLETE",
    total: totalHundredths === null ? null : totalHundredths / 100,
  };
}

export function resultCorrectionView(correction: { reason: string; openedAt: Date } | null, expiresAt: Date | null, now: Date) {
  return correction ? { reason: correction.reason, openedAt: correction.openedAt, expiresAt,
    expired: expiresAt !== null && now >= expiresAt } : null;
}

export function calculateDraftValues(rules: Awaited<ReturnType<typeof resolveAcademicGrading>>, scores: Scores) {
  try {
    const { total, grade, passed } = calculateAcademicResult(rules.assessment, rules.grading, scores);
    return { scores, totalHundredths: total === null ? null : markInHundredths(total), grade, passed };
  } catch (error) {
    if (error instanceof InvalidAcademicScores) throw new BadRequestError({ message: error.message });
    throw error;
  }
}

export function changedAcademicScores(before: Scores, after: Scores) {
  const previous = new Map(before.map(({ componentKey, score }) => [componentKey, score]));
  const current = new Map(after.map(({ componentKey, score }) => [componentKey, score]));
  return [...new Set([...previous.keys(), ...current.keys()])]
    .filter((key) => previous.get(key) !== current.get(key)).sort()
    .map((componentKey) => ({ componentKey, before: previous.get(componentKey) ?? null, after: current.get(componentKey) ?? null }));
}
