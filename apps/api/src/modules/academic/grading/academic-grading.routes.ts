import { Router } from "express";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { listResponse, successResponse } from "../../../shared/http/api-response.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema, emptyActionSchema, pageSchema } from "../academic.schema.js";
import {
  assessmentSchemeSchema, gradingConfigurationSchema, gradingOfferingSchema, gradingPreviewSchema, gradingSchemeSchema,
} from "./academic-grading.schema.js";
import { configureAcademicGrading, effectiveAcademicGrading, listAcademicGrading, previewAcademicResult } from "./academic-grading.service.js";
import { createAcademicScheme, editAcademicScheme, getAcademicScheme, listAcademicSchemes, publishAcademicScheme } from "./academic-scheme.service.js";

export function createAcademicGradingRouter(): Router {
  const router = Router();
  for (const [kind, schema] of [["assessment", assessmentSchemeSchema], ["grading", gradingSchemeSchema]] as const) {
    const path = `/${kind}-schemes`;
    router.post(path, requireJsonContentType, async (request, response) => {
      const scheme = await createAcademicScheme(academicActor(request).schoolId, kind, schema.parse(request.body));
      response.status(201).json(successResponse(scheme));
    });
    router.get(path, async (request, response) => {
      const page = pageSchema.parse(request.query);
      const { records, total } = await listAcademicSchemes(academicActor(request).schoolId, kind, page);
      response.json(listResponse(records, { ...page, total }));
    });
    router.get(`${path}/:id`, async (request, response) => {
      const scheme = await getAcademicScheme(academicActor(request).schoolId, kind, academicIdSchema.parse(request.params.id));
      response.json(successResponse(scheme));
    });
    router.put(`${path}/:id`, requireJsonContentType, async (request, response) => {
      const scheme = await editAcademicScheme(academicActor(request).schoolId, kind,
        academicIdSchema.parse(request.params.id), schema.parse(request.body));
      response.json(successResponse(scheme));
    });
    router.post(`${path}/:id/publish`, requireJsonContentType, async (request, response) => {
      emptyActionSchema.parse(request.body);
      const scheme = await publishAcademicScheme(academicActor(request).schoolId, kind, academicIdSchema.parse(request.params.id));
      response.json(successResponse(scheme));
    });
  }

  const configurations = "/terms/:termId/grading-configuration";
  router.put(configurations, requireJsonContentType, async (request, response) => {
    const configuration = await configureAcademicGrading(academicActor(request).schoolId,
      academicIdSchema.parse(request.params.termId), gradingConfigurationSchema.parse(request.body));
    response.json(successResponse(configuration));
  });
  router.get(configurations, async (request, response) => {
    const page = pageSchema.parse(request.query);
    const { records, total } = await listAcademicGrading(academicActor(request).schoolId,
      academicIdSchema.parse(request.params.termId), page);
    response.json(listResponse(records, { ...page, total }));
  });
  router.get(`${configurations}/effective`, async (request, response) => {
    const rules = await effectiveAcademicGrading(academicActor(request).schoolId,
      academicIdSchema.parse(request.params.termId), gradingOfferingSchema.parse(request.query));
    response.json(successResponse(rules));
  });
  router.post("/terms/:termId/grading-preview", requireJsonContentType, async (request, response) => {
    const preview = await previewAcademicResult(academicActor(request).schoolId,
      academicIdSchema.parse(request.params.termId), gradingPreviewSchema.parse(request.body));
    response.json(successResponse(preview));
  });
  return router;
}
