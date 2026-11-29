import { describe, expect, it } from "vitest";

import { regularEntryOpen, requireResultEntryWindow, requireResultWorkflowWindow } from "./academic-result-policy.js";

const teacherCutoff = new Date("2030-12-14T15:00:00.000Z");
const correctionCutoff = new Date("2031-01-17T23:00:00.000Z");
const term = { status: "ACTIVE" as const, teacherEntryClosesAt: teacherCutoff, resultCorrectionsCloseAt: correctionCutoff };
const current = { published: false, correctionOpen: false, enrollmentEnded: false };
const justBefore = (value: Date) => new Date(value.getTime() - 1);

describe("academic result windows", () => {
  it("closes ordinary edits at the exact cutoff and opens only the requested draft afterward", () => {
    expect(regularEntryOpen(term, justBefore(teacherCutoff))).toBe(true);
    expect(regularEntryOpen(term, teacherCutoff)).toBe(false);
    expect(() => requireResultEntryWindow(term, current, "APPROVED", justBefore(teacherCutoff))).not.toThrow();
    expect(() => requireResultEntryWindow(term, current, "DRAFT", teacherCutoff)).toThrow();
    expect(() => requireResultEntryWindow(term, { ...current, correctionOpen: true }, "DRAFT", teacherCutoff)).not.toThrow();
    expect(() => requireResultEntryWindow(term, { ...current, correctionOpen: true }, "SUBMITTED", teacherCutoff)).toThrow();
  });

  it("keeps approved corrections available on ended enrollments in closed terms before the next-term deadline", () => {
    const closed = { ...term, status: "CLOSED" as const };
    const caseScope = { published: true, correctionOpen: true, enrollmentEnded: true };
    expect(() => requireResultEntryWindow(closed, caseScope, "DRAFT", justBefore(correctionCutoff))).not.toThrow();
    expect(() => requireResultWorkflowWindow(closed, caseScope, correctionCutoff)).toThrow();
    expect(() => requireResultWorkflowWindow(closed, { ...caseScope, correctionOpen: false }, justBefore(correctionCutoff))).toThrow();
    expect(() => requireResultWorkflowWindow(closed, { ...caseScope, published: false }, justBefore(correctionCutoff))).toThrow();
  });
});
