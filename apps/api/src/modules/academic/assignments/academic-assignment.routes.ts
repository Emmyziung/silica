import { Router } from "express";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { listResponse, successResponse } from "../../../shared/http/api-response.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema } from "../academic.schema.js";
import { academicAssignmentListSchema, classTeacherSchema, replacementStaffSchema, subjectOfferingSchema } from "./academic-assignment.schema.js";
import { createClassTeacher, createSubjectOffering, listSubjectOfferings, listTeachingAssignments, replaceTeachingAssignment } from "./academic-assignment.service.js";
import { assignTeacherSubjects, classSubjectsSchema, configureClassSubjects, teacherSubjectsSchema } from "./class-subjects.service.js";

import { applyBulkClassSubjects, applyBulkClassSubjectsSchema, bulkClassSubjectsSchema, previewBulkClassSubjects } from "./bulk-class-subjects.service.js";

export function createAcademicAssignmentRouter(): Router {
  const router = Router();
  router.post("/terms/:termId/bulk-class-subjects/preview", requireJsonContentType, async (request, response) => {
    response.json(successResponse(await previewBulkClassSubjects(academicActor(request), academicIdSchema.parse(request.params.termId),
      bulkClassSubjectsSchema.parse(request.body))));
  });
  router.post("/terms/:termId/bulk-class-subjects", requireJsonContentType, async (request, response) => {
    response.json(successResponse(await applyBulkClassSubjects(academicActor(request), academicIdSchema.parse(request.params.termId),
      applyBulkClassSubjectsSchema.parse(request.body))));
  });
  router.put("/terms/:termId/classes/:classId/subjects", requireJsonContentType, async (request, response) => {
    const subjects = await configureClassSubjects(academicActor(request), academicIdSchema.parse(request.params.termId),
      academicIdSchema.parse(request.params.classId), classSubjectsSchema.parse(request.body));
    response.json(successResponse(subjects));
  });
  router.put("/terms/:termId/teacher-subjects", requireJsonContentType, async (request, response) => {
    const assignment = await assignTeacherSubjects(academicActor(request), academicIdSchema.parse(request.params.termId), teacherSubjectsSchema.parse(request.body));
    response.json(successResponse(assignment));
  });
  router.post("/terms/:termId/class-teachers", requireJsonContentType, async (request, response) => {
    const scope = { ...academicActor(request), termId: academicIdSchema.parse(request.params.termId) };
    const assignment = await createClassTeacher(scope, classTeacherSchema.parse(request.body));
    response.status(201).json(successResponse(assignment));
  });
  router.post("/terms/:termId/subject-offerings", requireJsonContentType, async (request, response) => {
    const scope = { ...academicActor(request), termId: academicIdSchema.parse(request.params.termId) };
    const offering = await createSubjectOffering(scope, subjectOfferingSchema.parse(request.body));
    response.status(201).json(successResponse(offering));
  });
  router.post("/terms/:termId/assignments/:id/replace", requireJsonContentType, async (request, response) => {
    const scope = { ...academicActor(request), termId: academicIdSchema.parse(request.params.termId) };
    const { staffId } = replacementStaffSchema.parse(request.body);
    const assignment = await replaceTeachingAssignment(scope, academicIdSchema.parse(request.params.id), staffId);
    response.json(successResponse(assignment));
  });
  for (const [path, list] of [
    ["assignments", listTeachingAssignments], ["subject-offerings", listSubjectOfferings],
  ] as const) {
    router.get(`/terms/:termId/${path}`, async (request, response) => {
      const query = academicAssignmentListSchema.parse(request.query);
      const { records, total } = await list(academicActor(request).schoolId, academicIdSchema.parse(request.params.termId), query);
      response.json(listResponse<(typeof records)[number]>(records, { page: query.page, pageSize: query.pageSize, total }));
    });
  }
  return router;
}
