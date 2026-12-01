import { Router } from "express";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { listResponse, successResponse } from "../../../shared/http/api-response.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema, emptyActionSchema } from "../academic.schema.js";
import { catalogEntrySchema, catalogListSchema, classroomSchema } from "./academic-catalog.schema.js";
import {
  archiveCatalogEntry, createCatalogEntry, ensureStarterClass, getCatalogEntry, listCatalogEntries, removeUnusedClass, renameCatalogEntry,
} from "./academic-catalog.service.js";

export function createAcademicCatalogRouter(): Router {
  const router = Router();
  router.post("/classes/starter", requireJsonContentType, async (request, response) => {
    emptyActionSchema.parse(request.body);
    response.json(successResponse(await ensureStarterClass(academicActor(request).schoolId)));
  });
  router.delete("/classes/:id", async (request, response) => {
    const id = academicIdSchema.parse(request.params.id);
    response.json(successResponse(await removeUnusedClass(academicActor(request).schoolId, id)));
  });

  for (const kind of ["classes", "subjects"] as const) {
    router.post(`/${kind}`, requireJsonContentType, async (request, response) => {
      const { name, parallelGroup } = kind === "classes" ? classroomSchema.parse(request.body) : { ...catalogEntrySchema.parse(request.body), parallelGroup: undefined };
      response.status(201).json(successResponse(await createCatalogEntry(academicActor(request).schoolId, kind, name, parallelGroup)));
    });
    router.get(`/${kind}`, async (request, response) => {
      const query = catalogListSchema.parse(request.query);
      const { records, total } = await listCatalogEntries(academicActor(request).schoolId, kind, query);
      response.json(listResponse(records, { page: query.page, pageSize: query.pageSize, total }));
    });
    router.get(`/${kind}/:id`, async (request, response) => {
      const entry = await getCatalogEntry(academicActor(request).schoolId, kind, academicIdSchema.parse(request.params.id));
      response.json(successResponse(entry));
    });
    router.patch(`/${kind}/:id`, requireJsonContentType, async (request, response) => {
      const { name, parallelGroup } = kind === "classes" ? classroomSchema.parse(request.body) : { ...catalogEntrySchema.parse(request.body), parallelGroup: undefined };
      const entry = await renameCatalogEntry(academicActor(request).schoolId, kind, academicIdSchema.parse(request.params.id), name, parallelGroup);
      response.json(successResponse(entry));
    });
    router.post(`/${kind}/:id/archive`, requireJsonContentType, async (request, response) => {
      emptyActionSchema.parse(request.body);
      const entry = await archiveCatalogEntry(academicActor(request), kind, academicIdSchema.parse(request.params.id));
      response.json(successResponse(entry));
    });
  }
  return router;
}
