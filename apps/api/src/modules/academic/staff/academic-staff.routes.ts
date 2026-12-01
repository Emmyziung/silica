import { Router } from "express";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { listResponse, successResponse } from "../../../shared/http/api-response.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema, pageSchema } from "../academic.schema.js";
import { enforceProtectedRate } from "../../auth/rate-limits/protected-rate-limit.js";
import { academicStaffCreateSchema, academicStaffInvitationSchema, academicStaffUpdateSchema } from "./academic-staff.schema.js";
import { createAcademicStaff, getAcademicStaff, inviteAcademicTeacher, listAcademicStaff, renameAcademicStaff } from "./academic-staff.service.js";

export function createAcademicStaffRouter(): Router {
  const router = Router();
  router.post("/staff/invite", requireJsonContentType, async (request, response) => {
    const { email, displayName } = academicStaffInvitationSchema.parse(request.body);
    await enforceProtectedRate(request, "INVITATION");
    response.status(201).json(successResponse(await inviteAcademicTeacher(academicActor(request), email, displayName)));
  });
  router.post("/staff", requireJsonContentType, async (request, response) => {
    const staff = await createAcademicStaff(academicActor(request).schoolId, academicStaffCreateSchema.parse(request.body));
    response.status(201).json(successResponse(staff));
  });
  router.get("/staff", async (request, response) => {
    const page = pageSchema.parse(request.query);
    const { records, total } = await listAcademicStaff(academicActor(request).schoolId, page);
    response.json(listResponse(records, { ...page, total }));
  });
  router.get("/staff/:id", async (request, response) => {
    const staff = await getAcademicStaff(academicActor(request).schoolId, academicIdSchema.parse(request.params.id));
    response.json(successResponse(staff));
  });
  router.patch("/staff/:id", requireJsonContentType, async (request, response) => {
    const { displayName } = academicStaffUpdateSchema.parse(request.body);
    const staff = await renameAcademicStaff(academicActor(request).schoolId, academicIdSchema.parse(request.params.id), displayName);
    response.json(successResponse(staff));
  });
  return router;
}
