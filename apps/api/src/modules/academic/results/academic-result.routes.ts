import { Router, type RequestHandler } from "express";
import { z } from "zod";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { listResponse, successResponse } from "../../../shared/http/api-response.js";
import { createCsrfProtection } from "../../auth/csrf/csrf.middleware.js";
import { authenticatedCsrfBinding, tenantCsrfOrigin } from "../../auth/csrf/csrf-origin.js";
import { enforceProtectedRate } from "../../auth/rate-limits/protected-rate-limit.js";
import { requireRoles } from "../../auth/sessions/session.middleware.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema, pageSchema } from "../academic.schema.js";
import { requireAcademicRecord } from "../academic-transaction.js";
import { listAssignedContactClasses, listClassContacts, setClassContact } from "../students/academic-guardian.service.js";
import { userEmailSchema } from "../../users/user-identity.schema.js";
import { setElectiveParticipation } from "./academic-elective.service.js";
import { listLateEntryCandidates } from "./academic-late-entry.js";
import { createAcademicReportRouter } from "./academic-report.routes.js";
import {
  createAcademicResultLifecycleRouter, resultEntryOfferingPath, resultEntryPath, resultEntryResultPath, resultEntryTermPath,
} from "./academic-result-lifecycle.routes.js";
import { academicResultTargetSchema } from "./academic-result-lifecycle.schema.js";
import { academicResultWriteSchema } from "./academic-result.schema.js";
import { readResultWorkspace } from "./academic-result-workspace.js";
import { academicResultRoster, academicResultRules, getAcademicResult, getAcademicResultOffering, listAcademicResultOfferings, saveAcademicResult } from "./academic-result.service.js";

const rosterPage = pageSchema.extend({ participation: z.enum(["included", "excluded"]).default("included") });
const participationSchema = z.strictObject({ included: z.boolean() });

export function createAcademicResultRouter(authenticate: RequestHandler): Router {
  const router = Router();
  const offerings = resultEntryTermPath + "/offerings";
  const offering = resultEntryOfferingPath;
  const result = resultEntryResultPath;
  router.use(resultEntryPath, authenticate, requireRoles("TEACHER", "SCHOOL_ADMIN"));
  router.use(createAcademicResultLifecycleRouter());
  router.use(createAcademicReportRouter(resultEntryTermPath));

  const contacts = resultEntryTermPath + "/classes/:classId/contacts";
  router.get(resultEntryTermPath + "/contact-classes", async (request, response) => {
    response.json(successResponse(await listAssignedContactClasses(academicActor(request), academicIdSchema.parse(request.params.termId))));
  });
  router.get(contacts, async (request, response) => {
    response.json(successResponse(await listClassContacts(academicActor(request), academicIdSchema.parse(request.params.termId), academicIdSchema.parse(request.params.classId))));
  });
  router.put(contacts + "/:enrollmentId", createCsrfProtection(authenticatedCsrfBinding(tenantCsrfOrigin)), requireJsonContentType, async (request, response) => {
    const { parentEmail } = z.strictObject({ parentEmail: userEmailSchema.nullable() }).parse(request.body);
    response.json(successResponse(await setClassContact(academicActor(request), academicIdSchema.parse(request.params.termId),
      academicIdSchema.parse(request.params.classId), academicIdSchema.parse(request.params.enrollmentId), parentEmail)));
  });

  router.get(offerings, async (request, response) => {
    const page = pageSchema.parse(request.query);
    const { records, total } = await listAcademicResultOfferings(academicActor(request), academicIdSchema.parse(request.params.termId), page);
    response.json(listResponse(records, { ...page, total }));
  });
  router.get(offering, async (request, response) => {
    response.json(successResponse(await getAcademicResultOffering(academicActor(request), academicIdSchema.parse(request.params.termId),
      academicIdSchema.parse(request.params.offeringId))));
  });
  router.get(offering + "/roster", async (request, response) => {
    const { participation, ...page } = rosterPage.parse(request.query);
    const { records, total } = await academicResultRoster(academicActor(request), academicIdSchema.parse(request.params.termId),
      academicIdSchema.parse(request.params.offeringId), page, undefined, participation === "excluded");
    response.json(listResponse(records, { ...page, total }));
  });
  router.put(offering + "/roster/:enrollmentId/participation", createCsrfProtection(authenticatedCsrfBinding(tenantCsrfOrigin)),
    requireJsonContentType, async (request, response) => {
      const target = academicResultTargetSchema.parse(request.params);
      const { included } = participationSchema.parse(request.body);
      await enforceProtectedRate(request, "RESULT_WRITE");
      response.json(successResponse(await setElectiveParticipation(academicActor(request), target, included)));
    });
  router.get(offering + "/roster/:enrollmentId", async (request, response) => {
    const target = academicResultTargetSchema.parse(request.params);
    const { records } = await academicResultRoster(academicActor(request), target.termId, target.offeringId, { page: 1, pageSize: 1 }, target.enrollmentId);
    response.json(successResponse(requireAcademicRecord(records[0])));
  });
  router.get(offering + "/rules", async (request, response) => {
    response.json(successResponse(await academicResultRules(academicActor(request), academicIdSchema.parse(request.params.termId),
      academicIdSchema.parse(request.params.offeringId))));
  });
  router.get(offering + "/late-entry-candidates", requireRoles("SCHOOL_ADMIN"), async (request, response) => {
    const page = pageSchema.parse(request.query);
    const { records, total } = await listLateEntryCandidates(academicActor(request), academicIdSchema.parse(request.params.termId),
      academicIdSchema.parse(request.params.offeringId), page);
    response.json(listResponse(records, { ...page, total }));
  });
  router.get(result + "/workspace", async (request, response) => {
    const target = academicResultTargetSchema.parse(request.params);
    response.json(successResponse(await readResultWorkspace(academicActor(request), target)));
  });
  router.get(result, async (request, response) => {
    response.json(successResponse(await getAcademicResult(academicActor(request), academicIdSchema.parse(request.params.termId),
      academicIdSchema.parse(request.params.offeringId), academicIdSchema.parse(request.params.enrollmentId))));
  });
  router.put(result, createCsrfProtection(authenticatedCsrfBinding(tenantCsrfOrigin)), requireJsonContentType, async (request, response) => {
    const actor = academicActor(request);
    const target = academicResultTargetSchema.parse(request.params);
    const input = academicResultWriteSchema.parse(request.body);
    await enforceProtectedRate(request, "RESULT_WRITE");
    const draft = await saveAcademicResult(actor, target, input);
    response.status(draft.revision === 1 ? 201 : 200).json(successResponse(draft));
  });
  return router;
}
