import type { AssessmentComponent, RosterRow } from "../staff-api";
import { studentName } from "../staff-api";
import type { ImportIssue, ImportRow } from "./import-types";
import { downloadSpreadsheet, readSpreadsheet, spreadsheetCell } from "./spreadsheet";

const identityHeadings = ["Offering ID", "Enrollment ID", "Result revision", "Admission number", "Student"];
function markHeading({ key, name, maximum }: AssessmentComponent) {
  return `${key} · ${name} / ${maximum}`;
}

export function downloadMarksTemplate(offeringId: string, roster: { enrollmentId: string; student: RosterRow["student"]; revision: number }[], components: AssessmentComponent[]) {
  return downloadSpreadsheet("marks-template", [
    [...identityHeadings, ...components.map(markHeading)],
    ...roster.map(({ enrollmentId, revision, student }) => [
      offeringId, enrollmentId, revision, student.admissionNumber, studentName(student), ...components.map(() => null),
    ]),
  ]);
}

export async function readMarksSpreadsheet(file: File, offeringId: string, components: AssessmentComponent[]) {
  const [head, ...body] = await readSpreadsheet(file);
  const expected = [...identityHeadings, ...components.map(markHeading)];
  const headings = head?.map((value) => String(value ?? "").trim()) ?? [];
  if (headings.length !== expected.length || !expected.every((value) => headings.filter((header) => header === value).length === 1)) {
    throw new Error("Download the current marks template for this subject and use its column headings.");
  }
  const reference = headings.indexOf("Enrollment ID");
  const revisionField = headings.indexOf("Result revision");
  const offeringField = headings.indexOf("Offering ID");
  const assessment = components.map((entry) => ({ ...entry, index: headings.indexOf(markHeading(entry)) }));
  const rows: ImportRow[] = [];
  const issues: ImportIssue[] = [];
  const display = new Map<number, { name: string; entered: string }>();
  const occurrences = new Map<string, number>();
  const hasMarks = (cells: unknown[]) => assessment.some(({ index }) => spreadsheetCell(cells, index) !== "");
  for (const cells of body) {
    if (!hasMarks(cells)) continue;
    const id = spreadsheetCell(cells, reference).toLowerCase();
    occurrences.set(id, (occurrences.get(id) ?? 0) + 1);
  }
  for (const [offset, cells] of body.entries()) {
    if (!hasMarks(cells)) continue;
    const number = offset + 2;
    const enrollmentId = spreadsheetCell(cells, reference).toLowerCase();
    const revision = spreadsheetCell(cells, revisionField);
    if (spreadsheetCell(cells, offeringField) !== offeringId || !enrollmentId || !/^\d+$/u.test(revision)) {
      issues.push({ number, message: "Use the enrollment and revision from this subject’s current template." });
      continue;
    }
    if ((occurrences.get(enrollmentId) ?? 0) > 1) {
      issues.push({ number, message: "This enrollment appears more than once." });
      continue;
    }
    const scores = [];
    const invalid = [];
    const entered = [];
    for (const { index, key, name, maximum } of assessment) {
      const text = spreadsheetCell(cells, index);
      if (text === "") continue;
      const score = Number(text);
      if (!/^\d+(?:\.\d{1,2})?$/u.test(text) || score > maximum) invalid.push(name);
      else {
        scores.push({ componentKey: key, score });
        entered.push(`${name} ${score}`);
      }
    }
    if (invalid.length) {
      issues.push({ number, message: "Check the marks and obtainable scores for " + invalid.join(", ") + "." });
      continue;
    }
    rows.push({ number, input: { enrollmentId, revision: Number(revision), scores } });
    display.set(number, { name: spreadsheetCell(cells, headings.indexOf("Student")), entered: entered.join(" · ") });
  }
  if (!rows.length && !issues.length) throw new Error("Enter marks in the spreadsheet before importing it.");
  return { rows, issues, display };
}
