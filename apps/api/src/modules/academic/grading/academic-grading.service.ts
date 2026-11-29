import { withTenantTransaction, type TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { BadRequestError, ConflictError } from "../../../shared/errors/http-errors.js";
import { auditAcademicAction, type AcademicAuditActor } from "../academic-audit.js";
import { requireAcademicRecord, writeAcademicRecord } from "../academic-transaction.js";
import type { AcademicPage } from "../academic.schema.js";
import { AcademicCatalogRepository } from "../catalog/academic-catalog.repository.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import { lockEditableTerm } from "../periods/academic-period.service.js";
import {
  assessmentDefinitionSchema, gradingDefinitionSchema,
  type GradingConfigurationInput, type GradingOffering, type GradingPreviewInput,
} from "./academic-grading.schema.js";
import { AcademicGradingRepository } from "./academic-grading.repository.js";
import { AcademicSchemeRepository, type SchemeRecord } from "./academic-scheme.repository.js";
import { calculateAcademicResult, InvalidAcademicScores } from "./calculate-academic-result.js";

const specificity = ["CLASS_SUBJECT", "SUBJECT", "CLASS", "SCHOOL"] as const;

export class AcademicGradingUnavailableError extends ConflictError {
  constructor() {
    super({ message: "Configure both assessment and grading rules for this offering." });
  }
}

function ruleSource({ classId, subjectId }: { classId: string | null; subjectId: string | null }): typeof specificity[number] {
  if (classId && subjectId) return "CLASS_SUBJECT";
  if (subjectId) return "SUBJECT";
  return classId ? "CLASS" : "SCHOOL";
}

function requirePublished(scheme: SchemeRecord | null): void {
  if (!requireAcademicRecord(scheme).publishedAt) {
    throw new ConflictError({ message: "Publish the scheme before assigning it to a term." });
  }
}

export function configureAcademicGrading(actor: AcademicAuditActor, termId: string, input: GradingConfigurationInput) {
  const { schoolId } = actor;
  return writeAcademicRecord(schoolId, async (db) => {
    await lockEditableTerm(db, schoolId, termId);
    const repository = new AcademicGradingRepository(db, schoolId, termId);
    const { classId, subjectId, assessmentSchemeId, gradingSchemeId } = input;
    if (classId && subjectId) {
      requireAcademicRecord(await repository.offering({ classId, subjectId }));
    } else {
      if (classId) requireAcademicRecord(await new AcademicCatalogRepository(db, schoolId, "classes").entry(classId));
      if (subjectId) requireAcademicRecord(await new AcademicCatalogRepository(db, schoolId, "subjects").entry(subjectId));
    }
    if (assessmentSchemeId) requirePublished(await new AcademicSchemeRepository(db, schoolId, "assessment").scheme(assessmentSchemeId));
    if (gradingSchemeId) requirePublished(await new AcademicSchemeRepository(db, schoolId, "grading").scheme(gradingSchemeId));
    const before = await repository.configuration({ classId, subjectId });
    if ((before?.assessmentSchemeId ?? null) === assessmentSchemeId && (before?.gradingSchemeId ?? null) === gradingSchemeId) {
      return before;
    }
    const after = await repository.configure(input, before?.id);
    const entity = requireAcademicRecord(after ?? before);
    await auditAcademicAction(db, actor, "academic.grading_configured", "GRADING_CONFIGURATION", entity.id,
      { termId, classId, subjectId, before, after });
    return after;
  });
}

export function listAcademicGrading(schoolId: string, termId: string, page: AcademicPage) {
  return withTenantTransaction(schoolId, async (db) => {
    requireAcademicRecord(await new AcademicPeriodRepository(db, schoolId).term(termId));
    return new AcademicGradingRepository(db, schoolId, termId).list(page);
  }, "RepeatableRead");
}

export async function resolveAcademicGrading(db: TenantTransaction, schoolId: string, termId: string, offering: GradingOffering) {
  const repository = new AcademicGradingRepository(db, schoolId, termId);
  const { id: offeringId } = requireAcademicRecord(await repository.offering(offering));
  const pin = await repository.pinned(offeringId);
  if (pin) {
    return {
      offeringId,
      assessment: { id: pin.assessment.id, name: pin.assessment.name, source: pin.assessmentSource,
        ...assessmentDefinitionSchema.parse(pin.assessment.definition) },
      grading: { id: pin.grading.id, name: pin.grading.name, source: pin.gradingSource,
        ...gradingDefinitionSchema.parse(pin.grading.definition) },
    };
  }
  const candidates = await repository.candidates(offering);
  const ordered = candidates.map((candidate) => ({ ...candidate, source: ruleSource(candidate) }))
    .sort((a, b) => specificity.indexOf(a.source) - specificity.indexOf(b.source));
  const assessment = ordered.find((candidate) => candidate.assessment?.publishedAt);
  const grading = ordered.find((candidate) => candidate.grading?.publishedAt);
  if (!assessment?.assessment || !grading?.grading) {
    throw new AcademicGradingUnavailableError();
  }
  return {
    offeringId,
    assessment: { id: assessment.assessment.id, name: assessment.assessment.name, source: assessment.source,
      ...assessmentDefinitionSchema.parse(assessment.assessment.definition) },
    grading: { id: grading.grading.id, name: grading.grading.name, source: grading.source,
      ...gradingDefinitionSchema.parse(grading.grading.definition) },
  };
}

export function effectiveAcademicGrading(schoolId: string, termId: string, offering: GradingOffering) {
  return withTenantTransaction(schoolId, (db) => resolveAcademicGrading(db, schoolId, termId, offering));
}

export async function previewAcademicResult(schoolId: string, termId: string, { scores, ...offering }: GradingPreviewInput) {
  const rules = await effectiveAcademicGrading(schoolId, termId, offering);
  try {
    return { rules, result: calculateAcademicResult(rules.assessment, rules.grading, scores) };
  } catch (error: unknown) {
    if (error instanceof InvalidAcademicScores) throw new BadRequestError({ message: error.message });
    throw error;
  }
}
