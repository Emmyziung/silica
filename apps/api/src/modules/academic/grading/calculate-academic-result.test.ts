import { describe, expect, it } from "vitest";

import { assessmentDefinitionSchema, gradingDefinitionSchema } from "./academic-grading.schema.js";
import { calculateAcademicResult, InvalidAcademicScores } from "./calculate-academic-result.js";

const assessment = assessmentDefinitionSchema.parse({ components: [
  { key: "midterm", name: "Midterm", maximum: 33.33 },
  { key: "practice", name: "Practical", maximum: 33.33 },
  { key: "final", name: "Final", maximum: 33.34 },
] });
const grading = gradingDefinitionSchema.parse({ passMark: 50, bands: [
  { label: "F", minimum: 0 }, { label: "A", minimum: 70 }, { label: "B", minimum: 50 },
] });

describe("academic result calculation", () => {
  it.each([
    [3.33, 69.99, "B", true], [3.34, 70, "A", true], [33.34, 100, "A", true],
  ] as const)("grades the exact total when the final component is %s", (final, total, grade, passed) => {
    const result = calculateAcademicResult(assessment, grading, [
      { componentKey: "midterm", score: 33.33 }, { componentKey: "practice", score: 33.33 },
      { componentKey: "final", score: final },
    ]);
    expect(result).toEqual({ status: "COMPLETE", total, grade, passed, missingComponents: [] });
  });

  it("distinguishes a missing component from an entered zero", () => {
    const firstTwo = [{ componentKey: "midterm", score: 0 }, { componentKey: "practice", score: 0 }];
    expect(calculateAcademicResult(assessment, grading, firstTwo)).toMatchObject({
      status: "INCOMPLETE", total: null, grade: null, passed: null, missingComponents: ["final"],
    });
    expect(calculateAcademicResult(assessment, grading, [...firstTwo, { componentKey: "final", score: 0 }]))
      .toMatchObject({ status: "COMPLETE", total: 0, grade: "F", passed: false });
  });

  it.each([33.34, -1, 1.001, Number.NaN])("rejects a midterm score of %s", (score) => {
    expect(() => calculateAcademicResult(assessment, grading, [{ componentKey: "midterm", score }]))
      .toThrow(InvalidAcademicScores);
  });

  it("rejects unknown and duplicate component keys", () => {
    expect(() => calculateAcademicResult(assessment, grading, [{ componentKey: "unconfigured", score: 0 }]))
      .toThrow(InvalidAcademicScores);
    const score = { componentKey: "midterm", score: 0 };
    expect(() => calculateAcademicResult(assessment, grading, [score, score])).toThrow(InvalidAcademicScores);
  });

  it("rejects invalid or duplicate assessment components and incomplete grade coverage", () => {
    expect(assessmentDefinitionSchema.safeParse({ components: [
      { key: "exam", name: "Exam", maximum: 99.99 },
    ] }).success).toBe(false);
    expect(assessmentDefinitionSchema.safeParse({ components: [
      { key: "exam", name: "Exam 1", maximum: 50 }, { key: "exam", name: "Exam 2", maximum: 50 },
    ] }).success).toBe(false);
    for (const bands of [
      [{ label: "A", minimum: 70 }],
      [{ label: "A", minimum: 0 }, { label: "F", minimum: 0 }],
      [{ label: "A", minimum: 70 }, { label: "a", minimum: 0 }],
    ]) {
      expect(gradingDefinitionSchema.safeParse({ passMark: 50, bands }).success).toBe(false);
    }
  });
});
