import { Router, type RequestHandler } from "express";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { listResponse, successResponse } from "../../../shared/http/api-response.js";
import { requireRoles } from "../../auth/sessions/session.middleware.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema, emptyActionSchema, pageSchema } from "../academic.schema.js";
import { listAcademicTermCloseBlockers } from "./academic-period-blockers.js";
import {
  academicPeriodSchema, academicPeriodUpdateSchema, academicTermListSchema, academicTermSchema,
} from "./academic-period.schema.js";
import {
  createAcademicSession, createAcademicTerm, editAcademicSession, editAcademicTerm,
  getAcademicSession, getAcademicTerm, getActiveAcademicTerm, listAcademicSessions, listAcademicTerms, transitionAcademicTerm,
} from "./academic-period.service.js";

export function createActiveAcademicTermRouter(authenticate: RequestHandler): Router {
  const router = Router();
  router.get("/academic/terms/active", authenticate, requireRoles("SCHOOL_ADMIN", "TEACHER"), async (request, response) => {
    const term = await getActiveAcademicTerm(academicActor(request).schoolId);
    response.json(successResponse(term));
  });
  return router;
}

export function createAcademicPeriodRouter(): Router {
  const router = Router();

  router.post("/sessions", requireJsonContentType, async (request, response) => {
    const { schoolId } = academicActor(request);
    const session = await createAcademicSession(schoolId, academicPeriodSchema.parse(request.body));
    response.status(201).json(successResponse(session));
  });
  router.get("/sessions", async (request, response) => {
    const page = pageSchema.parse(request.query);
    const { records, total } = await listAcademicSessions(academicActor(request).schoolId, page);
    response.json(listResponse(records, { ...page, total }));
  });
  router.get("/sessions/:id", async (request, response) => {
    const session = await getAcademicSession(academicActor(request).schoolId, academicIdSchema.parse(request.params.id));
    response.json(successResponse(session));
  });
  router.patch("/sessions/:id", requireJsonContentType, async (request, response) => {
    const session = await editAcademicSession(academicActor(request).schoolId,
      academicIdSchema.parse(request.params.id), academicPeriodUpdateSchema.parse(request.body));
    response.json(successResponse(session));
  });

  router.post("/terms", requireJsonContentType, async (request, response) => {
    const term = await createAcademicTerm(academicActor(request).schoolId, academicTermSchema.parse(request.body));
    response.status(201).json(successResponse(term));
  });
  router.get("/terms", async (request, response) => {
    const query = academicTermListSchema.parse(request.query);
    const { records, total } = await listAcademicTerms(academicActor(request).schoolId, query);
    response.json(listResponse(records, { page: query.page, pageSize: query.pageSize, total }));
  });
  router.get("/terms/:id", async (request, response) => {
    const term = await getAcademicTerm(academicActor(request).schoolId, academicIdSchema.parse(request.params.id));
    response.json(successResponse(term));
  });
  router.get("/terms/:id/close-blockers", async (request, response) => {
    const page = pageSchema.parse(request.query);
    const { records, total } = await listAcademicTermCloseBlockers(academicActor(request).schoolId, academicIdSchema.parse(request.params.id), page);
    response.json(listResponse(records, { ...page, total }));
  });
  router.patch("/terms/:id", requireJsonContentType, async (request, response) => {
    const term = await editAcademicTerm(academicActor(request).schoolId,
      academicIdSchema.parse(request.params.id), academicPeriodUpdateSchema.parse(request.body));
    response.json(successResponse(term));
  });
  for (const [action, status] of [["activate", "ACTIVE"], ["close", "CLOSED"]] as const) {
    router.post(`/terms/:id/${action}`, requireJsonContentType, async (request, response) => {
      emptyActionSchema.parse(request.body);
      const term = await transitionAcademicTerm(academicActor(request).schoolId, academicIdSchema.parse(request.params.id), status);
      response.json(successResponse(term));
    });
  }
  return router;
}
