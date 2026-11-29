import type { AcademicResultStatus, AcademicTermStatus } from "../../../generated/prisma/enums.js";
import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError } from "../../../shared/errors/http-errors.js";

interface ResultWindows {
  status: AcademicTermStatus;
  teacherEntryClosesAt: Date | null;
  resultCorrectionsCloseAt: Date | null;
}

interface CorrectionScope {
  published: boolean;
  correctionOpen: boolean;
  enrollmentEnded: boolean;
}

export async function resultClock(db: TenantTransaction) {
  const [row] = await db.$queryRaw<{ milliseconds: number }[]>`
    SELECT (extract(epoch FROM clock_timestamp()) * 1000)::double precision AS milliseconds
  `;
  if (!row) throw new Error("Could not read the result workflow clock.");
  return new Date(row.milliseconds);
}

export function regularEntryOpen(term: ResultWindows, now: Date) {
  return term.status === "ACTIVE" && term.teacherEntryClosesAt !== null && now < term.teacherEntryClosesAt;
}

export function requireResultWorkflowWindow(term: ResultWindows, scope: CorrectionScope, now: Date) {
  if (scope.published) {
    if (!scope.correctionOpen || !term.resultCorrectionsCloseAt || now >= term.resultCorrectionsCloseAt) {
      throw new ConflictError({ message: "The published result has no correction window available." });
    }
    return;
  }
  if (term.status !== "ACTIVE") throw new ConflictError({ message: "This action requires an active term." });
  if (scope.enrollmentEnded) throw new ConflictError({ message: "This enrollment has ended." });
  if (!term.teacherEntryClosesAt) throw new ConflictError({ message: "Set the teacher entry cutoff before working on results." });
}

export function requireResultEntryWindow(
  term: ResultWindows, scope: CorrectionScope, status: AcademicResultStatus, now: Date,
) {
  requireResultWorkflowWindow(term, scope, now);
  const targetedDraft = scope.correctionOpen && status === "DRAFT";
  if (!targetedDraft && (scope.published || !regularEntryOpen(term, now))) {
    throw new ConflictError({ message: "Ask a school administrator to open a correction for this result." });
  }
}

export function requireResultRevision(current: { revision: number } | null, expected: number) {
  if ((current?.revision ?? 0) !== expected) {
    throw new ConflictError({ code: "RESULT_REVISION_CONFLICT", message: "The result changed. Reload it before continuing." });
  }
}
