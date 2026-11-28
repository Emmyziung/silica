import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError } from "../../../shared/errors/http-errors.js";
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

export function createAcademicScheme(schoolId: string, kind: SchemeKind, input: AcademicSchemeInput) {
  return writeAcademicRecord(schoolId, async (db) => schemeResponse(kind, await new AcademicSchemeRepository(db, schoolId, kind).create(input)));
}

export function listAcademicSchemes(schoolId: string, kind: SchemeKind, page: AcademicPage) {
  return withTenantTransaction(schoolId, async (db) => {
    const { records, total } = await new AcademicSchemeRepository(db, schoolId, kind).list(page);
    return { records: records.map((record) => schemeResponse(kind, record)), total };
  });
}

export function getAcademicScheme(schoolId: string, kind: SchemeKind, id: string) {
  return withTenantTransaction(schoolId, async (db) =>
    schemeResponse(kind, requireAcademicRecord(await new AcademicSchemeRepository(db, schoolId, kind).scheme(id))),
  );
}

export function editAcademicScheme(schoolId: string, kind: SchemeKind, id: string, { name, ...definition }: AcademicSchemeInput) {
  return writeAcademicRecord(schoolId, async (db) => {
    const repository = new AcademicSchemeRepository(db, schoolId, kind);
    requireAcademicRecord(await repository.scheme(id));
    const { count } = await repository.changeDraft(id, { name, definition });
    if (count === 0) throw new ConflictError({ message: "Published schemes are fixed. Create a new scheme version to change the rules." });
    return schemeResponse(kind, requireAcademicRecord(await repository.scheme(id)));
  });
}

export function publishAcademicScheme(schoolId: string, kind: SchemeKind, id: string) {
  return writeAcademicRecord(schoolId, async (db) => {
    const repository = new AcademicSchemeRepository(db, schoolId, kind);
    const draft = requireAcademicRecord(await repository.scheme(id));
    if (draft.publishedAt) return schemeResponse(kind, draft);
    schemeDefinition(kind, draft.definition);
    await repository.changeDraft(id, { publishedAt: new Date() });
    return schemeResponse(kind, requireAcademicRecord(await repository.scheme(id)));
  });
}
