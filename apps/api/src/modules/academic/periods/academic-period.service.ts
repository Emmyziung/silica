import { withTenantTransaction, type TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ERROR_CODES } from "../../../shared/errors/error-codes.js";
import { BadRequestError, ConflictError } from "../../../shared/errors/http-errors.js";
import type { AcademicPage } from "../academic.schema.js";
import { requireAcademicRecord, writeAcademicRecord } from "../academic-transaction.js";
import { AcademicPeriodRepository } from "./academic-period.repository.js";
import type {
  AcademicPeriodInput, AcademicPeriodUpdate, AcademicTermInput, AcademicTermList,
} from "./academic-period.schema.js";

type DateRange = { startsOn: Date; endsOn: Date };

function storedPeriod(input: AcademicPeriodInput) {
  if (input.startsOn > input.endsOn) {
    throw new BadRequestError({ message: "The start date must be on or before the end date." });
  }
  return { name: input.name, startsOn: new Date(input.startsOn), endsOn: new Date(input.endsOn) };
}

function calendarPeriod<T extends DateRange>(record: T) {
  return {
    ...record,
    startsOn: record.startsOn.toISOString().slice(0, 10),
    endsOn: record.endsOn.toISOString().slice(0, 10),
  };
}

function updatedPeriod(record: DateRange & { name: string }, changes: AcademicPeriodUpdate) {
  const current = calendarPeriod(record);
  return storedPeriod({
    name: changes.name ?? current.name,
    startsOn: changes.startsOn ?? current.startsOn,
    endsOn: changes.endsOn ?? current.endsOn,
  });
}

function requireDatesInSession(term: DateRange, session: DateRange): void {
  if (term.startsOn < session.startsOn || term.endsOn > session.endsOn) {
    throw new BadRequestError({ message: "Term dates must fall inside the academic session." });
  }
}

export async function lockEditableTerm(db: TenantTransaction, schoolId: string, id: string) {
  const term = requireAcademicRecord(await new AcademicPeriodRepository(db, schoolId).lockTerm(id));
  if (term.status === "CLOSED") throw new ConflictError({ message: "A closed term cannot be changed." });
  return term;
}

export function createAcademicSession(schoolId: string, input: AcademicPeriodInput) {
  const values = storedPeriod(input);
  return writeAcademicRecord(schoolId, async (db) =>
    calendarPeriod(await new AcademicPeriodRepository(db, schoolId).createSession(values)),
  );
}

export function getAcademicSession(schoolId: string, id: string) {
  return withTenantTransaction(schoolId, async (db) =>
    calendarPeriod(requireAcademicRecord(await new AcademicPeriodRepository(db, schoolId).session(id))),
  );
}

export function listAcademicSessions(schoolId: string, page: AcademicPage) {
  return withTenantTransaction(schoolId, async (db) => {
    const { records, total } = await new AcademicPeriodRepository(db, schoolId).listSessions(page);
    return { records: records.map(calendarPeriod), total };
  }, "RepeatableRead");
}

export function editAcademicSession(schoolId: string, id: string, input: AcademicPeriodUpdate) {
  return writeAcademicRecord(schoolId, async (db) => {
    const repository = new AcademicPeriodRepository(db, schoolId);
    const session = requireAcademicRecord(await repository.lockSession(id));
    const values = updatedPeriod(session, input);
    if (await repository.termOutsideSession(id, values)) {
      throw new ConflictError({ message: "The academic session must contain the dates of its existing terms." });
    }
    return calendarPeriod(await repository.updateSession(id, values));
  });
}

export function createAcademicTerm(schoolId: string, { academicSessionId, ...input }: AcademicTermInput) {
  const values = storedPeriod(input);
  return writeAcademicRecord(schoolId, async (db) => {
    const repository = new AcademicPeriodRepository(db, schoolId);
    const session = requireAcademicRecord(await repository.lockSession(academicSessionId));
    requireDatesInSession(values, session);
    return calendarPeriod(await repository.createTerm(academicSessionId, values));
  });
}

export function getAcademicTerm(schoolId: string, id: string) {
  return withTenantTransaction(schoolId, async (db) =>
    calendarPeriod(requireAcademicRecord(await new AcademicPeriodRepository(db, schoolId).term(id))),
  );
}

export function getActiveAcademicTerm(schoolId: string) {
  return withTenantTransaction(schoolId, async (db) => {
    const term = await new AcademicPeriodRepository(db, schoolId).activeTerm();
    return term ? calendarPeriod(term) : null;
  });
}

export function listAcademicTerms(schoolId: string, page: AcademicTermList) {
  return withTenantTransaction(schoolId, async (db) => {
    const repository = new AcademicPeriodRepository(db, schoolId);
    if (page.academicSessionId) requireAcademicRecord(await repository.session(page.academicSessionId));
    const { records, total } = await repository.listTerms(page);
    return { records: records.map(calendarPeriod), total };
  }, "RepeatableRead");
}

export function editAcademicTerm(schoolId: string, id: string, input: AcademicPeriodUpdate) {
  return writeAcademicRecord(schoolId, async (db) => {
    const repository = new AcademicPeriodRepository(db, schoolId);
    const { academicSessionId } = requireAcademicRecord(await repository.term(id));
    const session = requireAcademicRecord(await repository.lockSession(academicSessionId));
    const term = requireAcademicRecord(await repository.lockTerm(id));
    if (term.status !== "DRAFT") {
      throw new ConflictError({ message: "Only draft terms can change their calendar details." });
    }
    const values = updatedPeriod(term, input);
    requireDatesInSession(values, session);
    return calendarPeriod(await repository.updateTerm(id, values));
  });
}

export function transitionAcademicTerm(schoolId: string, id: string, status: "ACTIVE" | "CLOSED") {
  return writeAcademicRecord(schoolId, async (db) => {
    const repository = new AcademicPeriodRepository(db, schoolId);
    const term = requireAcademicRecord(await repository.lockTerm(id));
    const priorStatus = status === "ACTIVE" ? "DRAFT" : "ACTIVE";
    if (term.status !== priorStatus) {
      throw new ConflictError({ message: "The term is not in the required state for this action." });
    }
    if (status === "CLOSED" && await repository.pendingFirstPublication(id)) {
      throw new ConflictError({
        code: ERROR_CODES.ACADEMIC_TERM_CLOSE_BLOCKED,
        message: "Resolve results awaiting their first approval or publication before closing the term.",
      });
    }
    return calendarPeriod(await repository.updateTerm(id, { status }));
  });
}
