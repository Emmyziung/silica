import { Router } from "express";
import { z } from "zod";
import { requireJsonContentType } from "../../../middleware/require-json.js";
import { successResponse } from "../../../shared/http/api-response.js";
import { createCsrfProtection } from "../../auth/csrf/csrf.middleware.js";
import { authenticatedCsrfBinding, tenantCsrfOrigin } from "../../auth/csrf/csrf-origin.js";
import { enforceProtectedRate } from "../../auth/rate-limits/protected-rate-limit.js";
import { requireRoles } from "../../auth/sessions/session.middleware.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema, pageSchema } from "../academic.schema.js";
import { approveClassReports, listAssignedReportClasses, listClassReports, readStudentReport, transitionStudentReport } from "./academic-report.service.js";

const reportClassSchema = z.strictObject({ termId: academicIdSchema, classId: academicIdSchema });
const reportTargetSchema = reportClassSchema.extend({ enrollmentId: academicIdSchema });
const versionSchema = z.strictObject({ version: z.string().regex(/^[0-9a-f]{64}$/u) });
const rejectionSchema = versionSchema.extend({
  reason: z.string().trim().min(1).max(500),
  offeringIds: z.array(academicIdSchema).min(1).max(100)
    .refine((ids) => new Set(ids).size === ids.length, "Select each subject at most once."),
});

export function createAcademicReportRouter(termPath: string) {
  const router = Router();
  const reports = termPath + "/classes/:classId/reports";
  const report = reports + "/:enrollmentId";
  const csrf = createCsrfProtection(authenticatedCsrfBinding(tenantCsrfOrigin));
  const admin = requireRoles("SCHOOL_ADMIN");

  router.get(termPath + "/report-classes", requireRoles("TEACHER"), async (request, response) =>
    response.json(successResponse(await listAssignedReportClasses(academicActor(request), academicIdSchema.parse(request.params.termId)))));
  router.get(reports, async (request, response) =>
    response.json(successResponse(await listClassReports(academicActor(request), reportClassSchema.parse(request.params), pageSchema.parse(request.query)))));
  router.get(report, async (request, response) => {
    const { enrollmentId, ...scope } = reportTargetSchema.parse(request.params);
    response.json(successResponse(await readStudentReport(academicActor(request), scope, enrollmentId)));
  });
  router.post(reports + "/approve-all", admin, csrf, requireJsonContentType, async (request, response) => {
    const scope = reportClassSchema.parse(request.params);
    const { version } = versionSchema.parse(request.body);
    await enforceProtectedRate(request, "RESULT_WRITE");
    response.json(successResponse(await approveClassReports(academicActor(request), scope, version)));
  });
  for (const kind of ["send", "approve", "reject"] as const) {
    router.post(report + "/" + kind, kind === "send" ? requireRoles("TEACHER") : admin, csrf, requireJsonContentType, async (request, response) => {
      const { enrollmentId, ...scope } = reportTargetSchema.parse(request.params);
      const action = kind === "reject" ? { kind, ...rejectionSchema.parse(request.body) } : { kind, ...versionSchema.parse(request.body) };
      await enforceProtectedRate(request, "RESULT_WRITE");
      response.json(successResponse(await transitionStudentReport(academicActor(request), scope, enrollmentId, action)));
    });
  }
  return router;
}
