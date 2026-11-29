import { Router } from "express";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { listResponse, successResponse } from "../../../shared/http/api-response.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema, archiveListSchema, emptyActionSchema } from "../academic.schema.js";
import { studentProfileSchema, studentUpdateSchema } from "./academic-student.schema.js";
import { archiveStudentProfile, createStudentProfile, editStudentProfile, getStudentProfile, listStudentProfiles } from "./academic-student.service.js";

export function createAcademicStudentRouter(): Router {
  const router = Router();
  router.post("/students", requireJsonContentType, async (request, response) => {
    const student = await createStudentProfile(academicActor(request).schoolId, studentProfileSchema.parse(request.body));
    response.status(201).json(successResponse(student));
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
    const student = await editStudentProfile(academicActor(request).schoolId, academicIdSchema.parse(request.params.id),
      studentUpdateSchema.parse(request.body));
    response.json(successResponse(student));
  });
  router.post("/students/:id/archive", requireJsonContentType, async (request, response) => {
    emptyActionSchema.parse(request.body);
    response.json(successResponse(await archiveStudentProfile(academicActor(request), academicIdSchema.parse(request.params.id))));
  });
  return router;
}
