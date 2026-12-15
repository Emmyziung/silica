import { z } from "zod";
import { withTenantTransaction, type TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError, ForbiddenError } from "../../../shared/errors/http-errors.js";
import { auditAcademicAction } from "../academic-audit.js";
import { requireAcademicRecord, requireActiveAcademicAdmin, writeAcademicRecord } from "../academic-transaction.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import { reviewVersion } from "../results/academic-report-state.js";
import { AcademicResultRepository } from "../results/academic-result.repository.js";
import type { ResultActor } from "../results/academic-result-context.js";
import { familyStudentWhere } from "../students/family-result.service.js";
import { queueIssuedCardNotices } from "./report-card-notification.service.js";
import { reportLogoImage } from "./report-card-branding.js";
import { cardOrder, cardStudentFields, loadCardCandidates, readCardSettings } from "./report-card-candidates.js";
import { cardReferenceSchema, cardSnapshotSchema, type CardClass, type CardComments, type CardSettings, type CardStudent } from "./report-card.schema.js";

const issuedFields = { enrollmentId: true, version: true, issuedAt: true, snapshot: true } as const;
type StoredCard = { enrollmentId: string; version: number; issuedAt: Date; snapshot: unknown };
type Candidate = Awaited<ReturnType<typeof loadCardCandidates>>["rows"][number];

function issuedView({ snapshot, ...record }: StoredCard) {
  return { ...record, snapshot: cardSnapshotSchema.parse(snapshot) };
}

function requireAdmin(actor: ResultActor) {
  if (actor.role !== "SCHOOL_ADMIN") throw new ForbiddenError();
}

async function requireClassAccess(db: TenantTransaction, actor: ResultActor, { termId, classId }: CardClass) {
  if (actor.role === "SCHOOL_ADMIN") return;
  if (actor.role === "TEACHER" && await new AcademicResultRepository(db, actor.schoolId, termId).classAssignment(actor.userId, classId)) return;
  throw new ForbiddenError();
}

async function requireCardClass(db: TenantTransaction, schoolId: string, { termId, classId }: CardClass) {
  const [term, classroom] = await Promise.all([
    db.academicTerm.findUnique({ where: { schoolId_id: { schoolId, id: termId } }, select: { name: true } }),
    db.academicClass.findUnique({ where: { schoolId_id: { schoolId, id: classId } }, select: { name: true } }),
  ]);
  return { term: requireAcademicRecord(term).name, className: requireAcademicRecord(classroom).name };
}

function withCardWrite<T>(actor: ResultActor, termId: string, run: (db: TenantTransaction) => Promise<T>) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    requireAcademicRecord(await new AcademicPeriodRepository(db, actor.schoolId).lockTerm(termId));
    return run(db);
  });
}

export function listCardClasses(actor: ResultActor, termId: string) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    requireAcademicRecord(await db.academicTerm.findUnique({ where: { schoolId_id: { schoolId: actor.schoolId, id: termId } }, select: { id: true } }));
    return db.academicClass.findMany({ where: {
      schoolId: actor.schoolId, enrollments: { some: { termId } },
      ...(actor.role !== "SCHOOL_ADMIN" ? { teachingAssignments: { some: {
        schoolId: actor.schoolId, termId, endedAt: null, subjectOfferingId: null, staff: { userId: actor.userId },
      } } } : {}),
    }, orderBy: [{ name: "asc" }, { id: "asc" }], select: { id: true, name: true } });
  });
}

function fingerprint(row: Candidate, cohortVersion: string | null) {
  return row.ranked ? reviewVersion([row.preview, cohortVersion]) : row.preview;
}

function candidateSummary(row: Candidate, cohortVersion: string | null) {
  const { enrollmentId, student, endedAt, missingSubjects, ranked, current } = row;
  return {
    enrollmentId, student, endedAt, missingSubjects, ranked, ready: Boolean(row.snapshot),
    changed: Boolean(row.snapshot && current?.fingerprint !== fingerprint(row, cohortVersion)),
    current: current && { version: current.version, issuedAt: current.issuedAt },
  };
}

export function readCardClass(actor: ResultActor, scope: CardClass) {
  const { schoolId } = actor;
  return withTenantTransaction(schoolId, async (db) => {
    await requireClassAccess(db, actor, scope);
    if (actor.role === "SCHOOL_ADMIN") {
      const { className, term, rows, cohort, cohortReady, batchPreview, cohortVersion } = await loadCardCandidates(db, schoolId, scope);
      return { className, term, rows: rows.map((row) => candidateSummary(row, cohortVersion)),
        batchPreview, ranked: cohort.length > 0, cohortReady };
    }
    const labels = await requireCardClass(db, schoolId, scope);
    const enrollments = await db.academicEnrollment.findMany({ where: { schoolId, ...scope, reportCards: { some: {} } },
      orderBy: cardOrder, select: { id: true, student: { select: cardStudentFields }, endedAt: true,
        reportCards: { orderBy: { version: "desc" }, take: 1, select: { version: true, issuedAt: true } },
      } });
    return { ...labels, batchPreview: null, ranked: false, cohortReady: true, rows: enrollments.map(
      ({ id: enrollmentId, student, endedAt, reportCards: [current] }) =>
        ({ enrollmentId, student, endedAt, current, changed: false, ready: false, ranked: false, missingSubjects: [] }),
    ) };
  }, "RepeatableRead");
}

export function readCardStudent(actor: ResultActor, scope: CardStudent) {
  const { schoolId } = actor;
  return withTenantTransaction(schoolId, async (db) => {
    await requireClassAccess(db, actor, scope);
    const { enrollmentId, termId, classId } = scope;
    requireAcademicRecord(await db.academicEnrollment.findFirst({
      where: { schoolId, termId, classId, id: enrollmentId, ...(actor.role === "TEACHER" ? { reportCards: { some: {} } } : {}) },
      select: { id: true },
    }));
    const versions = await db.academicReportCard.findMany({ where: { schoolId, enrollmentId }, orderBy: { version: "desc" },
      select: { version: true, issuedAt: true } });
    if (actor.role !== "SCHOOL_ADMIN") return { versions, candidate: null };
    const { rows, cohortVersion } = await loadCardCandidates(db, schoolId, scope);
    const row = requireAcademicRecord(rows.find((entry) => entry.enrollmentId === enrollmentId) ?? null);
    return { versions, candidate: { ...candidateSummary(row, cohortVersion), snapshot: row.snapshot, preview: row.preview, comments: row.comments } };
  }, "RepeatableRead");
}

export function readIssuedCard(actor: ResultActor, scope: CardStudent, version: number, download = false) {
  const { schoolId } = actor;
  return withTenantTransaction(schoolId, async (db) => {
    await requireClassAccess(db, actor, scope);
    const card = issuedView(requireAcademicRecord(await db.academicReportCard.findFirst({
      where: { schoolId, version, enrollmentId: scope.enrollmentId, enrollment: { termId: scope.termId, classId: scope.classId } },
      select: issuedFields,
    })));
    if (download) await auditAcademicAction(db, actor, "academic.report_card_pdf_requested", "ENROLLMENT", scope.enrollmentId,
      { termId: scope.termId, version, count: 1 });
    return card;
  }, "RepeatableRead");
}

export function listGuardianCards(actor: ResultActor, studentId: string) {
  return withTenantTransaction(actor.schoolId, async (db) => {
    const student = requireAcademicRecord(await db.academicStudent.findFirst({ where: {
      schoolId: actor.schoolId, id: studentId, guardianLink: { guardianUserId: actor.userId },
    }, select: { enrollments: { where: { reportCards: { some: {} } }, orderBy: [{ term: { startsOn: "desc" } }, { id: "asc" }],
      select: { reportCards: { orderBy: { version: "desc" }, take: 1, select: issuedFields } },
    } } }));
    return student.enrollments.flatMap(({ reportCards }) => reportCards.map((card) => {
      const { enrollmentId, issuedAt, version, snapshot: { term, session, classroom } } = issuedView(card);
      return { enrollmentId, issuedAt, version, term, session, classroom };
    }));
  }, "RepeatableRead");
}

export function readGuardianCard(actor: ResultActor, studentId: string, enrollmentId: string, downloadVersion?: number) {
  return readFamilyCard(actor, enrollmentId, { studentId, currentDownloadVersion: downloadVersion });
}

export function readFamilyCard(actor: ResultActor, enrollmentId: string, options: {
  studentId?: string; version?: number; download?: boolean; currentDownloadVersion?: number | undefined;
} = {}) {
  const { schoolId } = actor;
  return withTenantTransaction(schoolId, async (db) => {
    const card = issuedView(requireAcademicRecord(await db.academicReportCard.findFirst({
      where: { schoolId, enrollmentId, ...(options.version === undefined ? {} : { version: options.version }),
        enrollment: { student: familyStudentWhere(actor, options.studentId) } },
      orderBy: { version: "desc" }, select: issuedFields,
    })));
    if (options.currentDownloadVersion !== undefined && card.version !== options.currentDownloadVersion) {
      throw new ConflictError({ message: "A newer report card was issued. Open the current card and try again." });
    }
    if (options.download || options.currentDownloadVersion !== undefined) {
      await auditAcademicAction(db, actor, "academic.report_card_pdf_requested", "ENROLLMENT", enrollmentId,
        { version: card.version, count: 1 });
    }
    const { logoId } = card.snapshot.school;
    return logoId ? { ...card, logo: await reportLogoImage(db, schoolId, logoId) } : card;
  }, "RepeatableRead");
}

export function getCardSettings(actor: ResultActor) {
  requireAdmin(actor);
  return withTenantTransaction(actor.schoolId, (db) => readCardSettings(db, actor.schoolId));
}

export function saveCardSettings(actor: ResultActor, settings: CardSettings) {
  requireAdmin(actor);
  return writeAcademicRecord(actor.schoolId, async (db) => {
    await requireActiveAcademicAdmin(db, actor);
    await db.academicReportCardSettings.upsert({
      where: { schoolId: actor.schoolId }, create: { schoolId: actor.schoolId, definition: settings }, update: { definition: settings },
    });
    return settings;
  });
}

export function saveCardComments(actor: ResultActor, scope: CardStudent, comments: CardComments) {
  requireAdmin(actor);
  return withCardWrite(actor, scope.termId, async (db) => {
    await requireActiveAcademicAdmin(db, actor);
    const { schoolId } = actor;
    const { enrollmentId, termId, classId } = scope;
    requireAcademicRecord(await db.academicEnrollment.findFirst({ where: { schoolId, id: enrollmentId, termId, classId }, select: { id: true } }));
    await db.academicReportCardComments.upsert({ where: { schoolId_enrollmentId: { schoolId, enrollmentId } },
      create: { schoolId, enrollmentId, ...comments }, update: comments });
    return comments;
  });
}

function requirePreview(expected: string, current: string | null) {
  if (expected !== current) throw new ConflictError({
    code: "REPORT_CARD_PREVIEW_CHANGED", message: "The report card preview changed. Review the latest published marks and try again.",
  });
}

export function issueCards(actor: ResultActor, scope: CardClass, preview: string, enrollmentId?: string) {
  requireAdmin(actor);
  const { schoolId } = actor;
  return withCardWrite(actor, scope.termId, async (db) => {
    await requireActiveAcademicAdmin(db, actor);
    const candidates = await loadCardCandidates(db, schoolId, scope);
    const { rows, cohort, cohortReady, cohortVersion, established, batchPreview } = candidates;
    let selected = rows.filter(({ snapshot }) => snapshot !== null);
    if (enrollmentId) {
      const row = requireAcademicRecord(rows.find((entry) => entry.enrollmentId === enrollmentId) ?? null);
      requirePreview(preview, row.preview);
      if (row.ranked) throw new ConflictError({ message: "Issue this student's ranked card with the class." });
      selected = [row];
    } else {
      requirePreview(preview, batchPreview);
      if (!cohortReady) throw new ConflictError({ message: "All students in the ranked cohort need complete published results before class issuance." });
      if (cohort.length && !established) await db.academicReportCardCohort.create({ data: { schoolId, ...scope, enrollmentIds: cohort } });
    }
    if (!selected.length) throw new ConflictError({ message: "Publish the applicable subjects before issuing report cards." });
    const issueTime = new Date();
    const cards = selected.map((row) => {
      const hash = requireAcademicRecord(fingerprint(row, cohortVersion));
      return { schoolId, enrollmentId: row.enrollmentId, snapshot: requireAcademicRecord(row.snapshot), issuedAt: issueTime, issuedById: actor.userId,
        fingerprint: hash, version: row.current?.fingerprint === hash ? row.current.version : (row.current?.version ?? 0) + 1 };
    });
    const newCards = cards.filter((card, index) => card.version !== selected[index]?.current?.version);
    if (newCards.length) {
      await db.academicReportCard.createMany({ data: newCards });
      await queueIssuedCardNotices(db, schoolId, newCards);
      await auditAcademicAction(db, actor, "academic.report_cards_issued", enrollmentId ? "ENROLLMENT" : "CLASS",
        enrollmentId ?? scope.classId, { termId: scope.termId, count: newCards.length });
    }
    return { issued: newCards.length, cards: cards.map(({ enrollmentId, version }) => ({ enrollmentId, version })) };
  });
}

export function prepareCardBatch(actor: ResultActor, scope: CardClass) {
  const { schoolId } = actor;
  return withCardWrite(actor, scope.termId, async (db) => {
    await requireClassAccess(db, actor, scope);
    await requireCardClass(db, schoolId, scope);
    const enrollments = await db.academicEnrollment.findMany({ where: { schoolId, ...scope, reportCards: { some: {} } },
      orderBy: cardOrder, select: { id: true, reportCards: { orderBy: { version: "desc" }, take: 1, select: { version: true } } } });
    const cards = enrollments.map(({ id: enrollmentId, reportCards: [card] }) => ({ enrollmentId, version: requireAcademicRecord(card ?? null).version }));
    if (!cards.length) throw new ConflictError({ message: "Issue at least one report card before preparing the class printout." });
    const fingerprint = reviewVersion(cards);
    const where = { schoolId, ...scope, fingerprint };
    const existing = await db.academicReportCardBatch.findUnique({ where: { schoolId_termId_classId_fingerprint: where } });
    const batch = existing ?? await db.academicReportCardBatch.create({ data: { ...where, cards } });
    await auditAcademicAction(db, actor, "academic.report_cards_prepared", "CLASS", scope.classId,
      { termId: scope.termId, batchId: batch.id, count: cards.length });
    return { id: batch.id, count: cards.length };
  });
}

export function readCardBatch(actor: ResultActor, batchId: string, download = false) {
  const { schoolId } = actor;
  return withTenantTransaction(schoolId, async (db) => {
    const batch = requireAcademicRecord(await db.academicReportCardBatch.findUnique({ where: { schoolId_id: { schoolId, id: batchId } } }));
    const { termId, classId } = batch;
    await requireClassAccess(db, actor, { termId, classId });
    const references = z.array(cardReferenceSchema).parse(batch.cards);
    const records = await db.academicReportCard.findMany({
      where: { schoolId, enrollment: { termId, classId }, OR: references }, select: issuedFields,
    });
    const byKey = new Map(records.map((record) => [record.enrollmentId + "/" + record.version, issuedView(record)]));
    const cards = references.map(({ enrollmentId, version }) => requireAcademicRecord(byKey.get(enrollmentId + "/" + version) ?? null));
    if (download) await auditAcademicAction(db, actor, "academic.report_card_pdf_requested", "CLASS", classId,
      { termId, batchId, count: cards.length });
    return { termId, classId, cards };
  }, "RepeatableRead");
}
