import { Router } from "express";
import { z } from "zod";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { listResponse, successResponse } from "../../../shared/http/api-response.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema, archiveListSchema, emptyActionSchema } from "../academic.schema.js";
import { enforceProtectedRate } from "../../auth/rate-limits/protected-rate-limit.js";
import { cancelReportCardNotice, listReportCardNotices, reportCardRecipientRole, resendReportCardNotice } from "../report-cards/report-card-notification.service.js";
import { studentCreationSchema, studentUpdateSchema } from "./academic-student.schema.js";
import { archiveStudentProfile, createStudentProfile, editStudentProfile, getStudentProfile, listStudentProfiles, previewStudentNumber } from "./academic-student.service.js";
import { importStudents, studentImportSchema } from "./student-import.service.js";
import { approveGuardianAccess, revokeGuardianAccess } from "./academic-guardian.service.js";

import { grantStudentAccess, resendStudentActivation, revokeStudentAccess, studentAccountInput } from "./student-account.service.js";

export function createAcademicStudentRouter(): Router {
  const router = Router();
  router.post("/students", requireJsonContentType, async (request, response) => {
    const student = await createStudentProfile(academicActor(request).schoolId, studentCreationSchema.parse(request.body));
    response.status(201).json(successResponse(student));
  });
  router.get("/students/generated-id", async (request, response) => {
    response.json(successResponse(await previewStudentNumber(academicActor(request).schoolId)));
  });
  router.post("/students/import", requireJsonContentType, async (request, response) => {
    response.json(successResponse(await importStudents(academicActor(request), studentImportSchema.parse(request.body))));
  });
  router.get("/students", async (request, response) => {
    const page = archiveListSchema.parse(request.query);
    const { records, total } = await listStudentProfiles(academicActor(request).schoolId, page);
    response.json(listResponse(records, { page: page.page, pageSize: page.pageSize, total }));
  });
  router.get("/students/:id", async (request, response) => {
    const student = await getStudentProfile(academicActor(request).schoolId, academicIdSchema.parse(request.params.id));
    response.json(successResponse(student));
  });
  router.patch("/students/:id", requireJsonContentType, async (request, response) => {
    const student = await editStudentProfile(academicActor(request), academicIdSchema.parse(request.params.id),
      studentUpdateSchema.parse(request.body));
    response.json(successResponse(student));
  });
  router.post("/students/:id/guardian", requireJsonContentType, async (request, response) => {
    emptyActionSchema.parse(request.body);
    const id = academicIdSchema.parse(request.params.id);
    await enforceProtectedRate(request, "INVITATION");
    response.json(successResponse(await approveGuardianAccess(academicActor(request), id)));
  });
  router.delete("/students/:id/guardian", async (request, response) => {
    response.json(successResponse(await revokeGuardianAccess(academicActor(request), academicIdSchema.parse(request.params.id))));
  });
  router.post("/students/:id/account", requireJsonContentType, async (request, response) => {
    const id = academicIdSchema.parse(request.params.id);
    const input = studentAccountInput.parse(request.body);
    await enforceProtectedRate(request, "INVITATION");
    response.json(successResponse(await grantStudentAccess(academicActor(request), id, input)));
  });
  router.delete("/students/:id/account", async (request, response) => {
    response.json(successResponse(await revokeStudentAccess(academicActor(request), academicIdSchema.parse(request.params.id))));
  });
  router.post("/students/:id/account/resend", requireJsonContentType, async (request, response) => {
    emptyActionSchema.parse(request.body);
    await enforceProtectedRate(request, "INVITATION");
    response.json(successResponse(await resendStudentActivation(academicActor(request), academicIdSchema.parse(request.params.id))));
  });
  router.get("/students/:id/report-notifications", async (request, response) => {
    response.set("Cache-Control", "private, no-store");
    response.json(successResponse(await listReportCardNotices(academicActor(request), academicIdSchema.parse(request.params.id))));
  });
  router.post("/students/:id/report-notifications/:enrollmentId/resend", requireJsonContentType, async (request, response) => {
    const studentId = academicIdSchema.parse(request.params.id);
    const enrollmentId = academicIdSchema.parse(request.params.enrollmentId);
    const { version, role } = z.strictObject({ version: z.number().int().min(1).max(2_147_483_647), role: reportCardRecipientRole }).parse(request.body);
    await enforceProtectedRate(request, "REPORT_CARD_NOTICE");
    response.set("Cache-Control", "private, no-store");
    response.json(successResponse(await resendReportCardNotice(academicActor(request), studentId, enrollmentId, version, role)));
  });
  router.post("/students/:id/report-notifications/:enrollmentId/cancel", requireJsonContentType, async (request, response) => {
    const studentId = academicIdSchema.parse(request.params.id);
    const enrollmentId = academicIdSchema.parse(request.params.enrollmentId);
    const { version, role } = z.strictObject({ version: z.number().int().min(1).max(2_147_483_647), role: reportCardRecipientRole }).parse(request.body);
    await enforceProtectedRate(request, "REPORT_CARD_NOTICE");
    response.json(successResponse(await cancelReportCardNotice(academicActor(request), studentId, enrollmentId, version, role)));
  });
  router.post("/students/:id/archive", requireJsonContentType, async (request, response) => {
    emptyActionSchema.parse(request.body);
    response.json(successResponse(await archiveStudentProfile(academicActor(request), academicIdSchema.parse(request.params.id))));
  });
  return router;
}
