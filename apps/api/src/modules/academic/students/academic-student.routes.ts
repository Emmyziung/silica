import { Router } from "express";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { listResponse, successResponse } from "../../../shared/http/api-response.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema, pageSchema } from "../academic.schema.js";
import { studentProfileSchema, studentUpdateSchema } from "./academic-student.schema.js";
import { createStudentProfile, editStudentProfile, getStudentProfile, listStudentProfiles } from "./academic-student.service.js";

export function createAcademicStudentRouter(): Router {
  const router = Router();
  router.post("/students", requireJsonContentType, async (request, response) => {
    const student = await createStudentProfile(academicActor(request).schoolId, studentProfileSchema.parse(request.body));
    response.status(201).json(successResponse(student));
  });
  router.get("/students", async (request, response) => {
    const page = pageSchema.parse(request.query);
    const { records, total } = await listStudentProfiles(academicActor(request).schoolId, page);
    response.json(listResponse(records, { ...page, total }));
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
  return router;
}
