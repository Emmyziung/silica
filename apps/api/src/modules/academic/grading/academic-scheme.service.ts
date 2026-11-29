import { isDeepStrictEqual } from "node:util";

import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError } from "../../../shared/errors/http-errors.js";
import { auditAcademicAction, type AcademicAuditActor } from "../academic-audit.js";
import { requireAcademicRecord, writeAcademicRecord } from "../academic-transaction.js";
import type { AcademicPage } from "../academic.schema.js";
import { assessmentDefinitionSchema, gradingDefinitionSchema, type AcademicSchemeInput } from "./academic-grading.schema.js";
import { AcademicSchemeRepository, type SchemeKind, type SchemeRecord } from "./academic-scheme.repository.js";

function schemeDefinition(kind: SchemeKind, definition: SchemeRecord["definition"]) {
  return kind === "assessment" ? assessmentDefinitionSchema.parse(definition) : gradingDefinitionSchema.parse(definition);
}

function schemeResponse(kind: SchemeKind, { definition, ...fields }: SchemeRecord) {
  return { ...fields, ...schemeDefinition(kind, definition) };
}

function schemeEntity(kind: SchemeKind) {
  return kind === "assessment" ? "ASSESSMENT_SCHEME" : "GRADING_SCHEME";
}

export function createAcademicScheme(actor: AcademicAuditActor, kind: SchemeKind, input: AcademicSchemeInput) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    const record = await new AcademicSchemeRepository(db, actor.schoolId, kind).create(input);
    await auditAcademicAction(db, actor, "academic.scheme_created", schemeEntity(kind), record.id,
      { before: null, after: { name: record.name, definition: schemeDefinition(kind, record.definition) } });
    return schemeResponse(kind, record);
  });
}

export function listAcademicSchemes(schoolId: string, kind: SchemeKind, page: AcademicPage) {
  return withTenantTransaction(schoolId, async (db) => {
    const { records, total } = await new AcademicSchemeRepository(db, schoolId, kind).list(page);
    return { records: records.map((record) => schemeResponse(kind, record)), total };
  }, "RepeatableRead");
}

export function getAcademicScheme(schoolId: string, kind: SchemeKind, id: string) {
  return withTenantTransaction(schoolId, async (db) =>
    schemeResponse(kind, requireAcademicRecord(await new AcademicSchemeRepository(db, schoolId, kind).scheme(id))),
  );
}

export function editAcademicScheme(actor: AcademicAuditActor, kind: SchemeKind, id: string, { name, ...definition }: AcademicSchemeInput) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    const repository = new AcademicSchemeRepository(db, actor.schoolId, kind);
    const before = requireAcademicRecord(await repository.lockScheme(id));
    if (before.publishedAt) throw new ConflictError({ message: "Published schemes are fixed. Create a new scheme version to change the rules." });
    const oldDefinition = schemeDefinition(kind, before.definition);
    if (before.name === name && isDeepStrictEqual(oldDefinition, definition)) return schemeResponse(kind, before);
    await repository.changeDraft(id, { name, definition });
    const updated = requireAcademicRecord(await repository.scheme(id));
    await auditAcademicAction(db, actor, "academic.scheme_changed", schemeEntity(kind), updated.id, {
      before: { name: before.name, definition: oldDefinition },
      after: { name: updated.name, definition: schemeDefinition(kind, updated.definition) },
    });
    return schemeResponse(kind, updated);
  });
}

export function publishAcademicScheme(actor: AcademicAuditActor, kind: SchemeKind, id: string) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    const repository = new AcademicSchemeRepository(db, actor.schoolId, kind);
    const draft = requireAcademicRecord(await repository.lockScheme(id));
    if (draft.publishedAt) return schemeResponse(kind, draft);
    schemeDefinition(kind, draft.definition);
    const publishedAt = new Date();
    await repository.changeDraft(id, { publishedAt });
    await auditAcademicAction(db, actor, "academic.scheme_published", schemeEntity(kind), draft.id, {
      before: { publishedAt: null }, after: { publishedAt: publishedAt.toISOString() },
    });
    return schemeResponse(kind, { ...draft, publishedAt });
  });
}
