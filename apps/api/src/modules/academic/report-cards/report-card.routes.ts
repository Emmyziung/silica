import { raw, Router, type RequestHandler } from "express";
import { z } from "zod";
import { requireJsonContentType } from "../../../middleware/require-json.js";
import { successResponse } from "../../../shared/http/api-response.js";
import { createCsrfProtection } from "../../auth/csrf/csrf.middleware.js";
import { authenticatedCsrfBinding, tenantCsrfOrigin } from "../../auth/csrf/csrf-origin.js";
import { requireRoles } from "../../auth/sessions/session.middleware.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema, emptyActionSchema } from "../academic.schema.js";
import { readReportLogo, removeReportLogo, reportLogoSize, reportLogoTypes, saveReportLogo } from "./report-card-branding.js";
import { readCardExport } from "./report-card-exports.js";
import { cardClassSchema, cardCommentsSchema, cardIssueSchema, cardSettingsSchema, cardStudentSchema, cardVersionSchema } from "./report-card.schema.js";
import {
  getCardSettings, issueCards, listCardClasses, prepareCardBatch, readCardBatch, readCardClass, readCardStudent,
  readIssuedCard, saveCardComments, saveCardSettings,
} from "./report-card.service.js";

export function createAcademicReportCardRouter(authenticate: RequestHandler) {
  const router = Router();
  const path = "/academic/report-cards";
  const classes = path + "/terms/:termId/classes";
  const classroom = classes + "/:classId";
  const student = classroom + "/students/:enrollmentId";
  const csrf = createCsrfProtection(authenticatedCsrfBinding(tenantCsrfOrigin));
  const admin = requireRoles("SCHOOL_ADMIN");
  router.use(path, authenticate, requireRoles("TEACHER", "SCHOOL_ADMIN"), (_request, response, next) => {
    response.set("Cache-Control", "private, no-store");
    next();
  });
  router.get(path + "/settings", admin, async (request, response) =>
    response.json(successResponse(await getCardSettings(academicActor(request)))));
  router.put(path + "/settings", admin, csrf, requireJsonContentType, async (request, response) =>
    response.json(successResponse(await saveCardSettings(academicActor(request), cardSettingsSchema.parse(request.body)))));
  router.put(path + "/settings/logo", admin, csrf, raw({ limit: reportLogoSize, type: reportLogoTypes, inflate: false }), async (request, response) =>
    response.json(successResponse(await saveReportLogo(academicActor(request), request.body, request.get("content-type") ?? ""))));
  router.delete(path + "/settings/logo", admin, csrf, async (request, response) =>
    response.json(successResponse(await removeReportLogo(academicActor(request)))));
  router.get(path + "/logos/:id", async (request, response) =>
    response.json(successResponse(await readReportLogo(academicActor(request).schoolId, academicIdSchema.parse(request.params.id)))));
  router.get(classes, async (request, response) =>
    response.json(successResponse(await listCardClasses(academicActor(request), academicIdSchema.parse(request.params.termId)))));
  router.get(classroom, async (request, response) =>
    response.json(successResponse(await readCardClass(academicActor(request), cardClassSchema.parse(request.params)))));
  router.get(classroom + "/exports/:kind/csv-page", admin, async (request, response) => {
    const query = z.strictObject({ cursor: academicIdSchema.optional(), asOf: z.iso.datetime().optional() })
      .refine(({ cursor, asOf }) => Boolean(cursor) === Boolean(asOf), "The continuation requires the original export date.").parse(request.query);
    response.json(successResponse(await readCardExport(academicActor(request), cardClassSchema.parse(request.params),
      z.enum(["results", "roster"]).parse(request.params.kind), "csv", { cursor: query.cursor, asOf: query.asOf ? new Date(query.asOf) : undefined })));
  });
  router.get(classroom + "/exports/:kind", admin, async (request, response) =>
    response.json(successResponse(await readCardExport(academicActor(request), cardClassSchema.parse(request.params),
      z.enum(["results", "roster"]).parse(request.params.kind), z.enum(["csv", "xlsx"]).parse(request.query.format)))));
  router.get(student, async (request, response) =>
    response.json(successResponse(await readCardStudent(academicActor(request), cardStudentSchema.parse(request.params)))));
  router.get(student + "/versions/:version", async (request, response) =>
    response.json(successResponse(await readIssuedCard(academicActor(request), cardStudentSchema.parse(request.params),
      cardVersionSchema.parse(request.params.version), request.query.download === "pdf"))));
  router.put(student + "/comments", admin, csrf, requireJsonContentType, async (request, response) =>
    response.json(successResponse(await saveCardComments(academicActor(request), cardStudentSchema.parse(request.params), cardCommentsSchema.parse(request.body)))));
  router.post(student + "/issue", admin, csrf, requireJsonContentType, async (request, response) => {
    const { preview } = cardIssueSchema.parse(request.body);
    const scope = cardStudentSchema.parse(request.params);
    response.json(successResponse(await issueCards(academicActor(request), scope, preview, scope.enrollmentId)));
  });
  router.post(classroom + "/issue", admin, csrf, requireJsonContentType, async (request, response) =>
    response.json(successResponse(await issueCards(academicActor(request), cardClassSchema.parse(request.params), cardIssueSchema.parse(request.body).preview))));
  router.post(classroom + "/batches", csrf, requireJsonContentType, async (request, response) => {
    emptyActionSchema.parse(request.body);
    response.json(successResponse(await prepareCardBatch(academicActor(request), cardClassSchema.parse(request.params))));
  });
  router.get(path + "/batches/:id", async (request, response) =>
    response.json(successResponse(await readCardBatch(academicActor(request), academicIdSchema.parse(request.params.id), request.query.download === "pdf"))));
  return router;
}
