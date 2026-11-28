import {
  isAcademicMark, markInHundredths,
  type AssessmentDefinition, type GradingDefinition, type GradingPreviewInput,
} from "./academic-grading.schema.js";

export class InvalidAcademicScores extends Error {}

export function calculateAcademicResult(
  assessment: AssessmentDefinition,
  grading: GradingDefinition,
  scores: GradingPreviewInput["scores"],
) {
  const maxima = new Map(assessment.components.map(({ key, maximum }) => [key, markInHundredths(maximum)]));
  const scored = new Set<string>();
  let total = 0;
  for (const { componentKey, score } of scores) {
    const maximum = maxima.get(componentKey);
    if (maximum === undefined || scored.has(componentKey)) {
      throw new InvalidAcademicScores("Score entries must use distinct, configured component keys.");
    }
    const points = markInHundredths(score);
    if (!isAcademicMark(score) || points > maximum) {
      throw new InvalidAcademicScores("A score falls outside its component's allowed range.");
    }
    total += points;
    scored.add(componentKey);
  }

  const missingComponents = assessment.components.filter(({ key }) => !scored.has(key)).map(({ key }) => key);
  if (missingComponents.length > 0) {
    return { status: "INCOMPLETE" as const, total: null, grade: null, passed: null, missingComponents };
  }

  const grade = [...grading.bands].sort((a, b) => b.minimum - a.minimum)
    .find(({ minimum }) => total >= markInHundredths(minimum));
  if (!grade) throw new Error("The grading scheme does not cover the calculated total.");

  return {
    status: "COMPLETE" as const, total: total / 100, grade: grade.label,
    passed: total >= markInHundredths(grading.passMark), missingComponents,
  };
}
