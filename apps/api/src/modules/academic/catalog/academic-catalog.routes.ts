import { Router } from "express";

import { requireJsonContentType } from "../../../middleware/require-json.js";
import { listResponse, successResponse } from "../../../shared/http/api-response.js";
import { academicActor } from "../academic-context.js";
import { academicIdSchema, emptyActionSchema } from "../academic.schema.js";
import { catalogEntrySchema, catalogListSchema } from "./academic-catalog.schema.js";
import {
  archiveCatalogEntry, createCatalogEntry, getCatalogEntry, listCatalogEntries, renameCatalogEntry,
} from "./academic-catalog.service.js";

export function createAcademicCatalogRouter(): Router {
  const router = Router();

  for (const kind of ["classes", "subjects"] as const) {
    router.post(`/${kind}`, requireJsonContentType, async (request, response) => {
      const { name } = catalogEntrySchema.parse(request.body);
      response.status(201).json(successResponse(await createCatalogEntry(academicActor(request).schoolId, kind, name)));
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
      const { name } = catalogEntrySchema.parse(request.body);
      const entry = await renameCatalogEntry(academicActor(request).schoolId, kind, academicIdSchema.parse(request.params.id), name);
      response.json(successResponse(entry));
    });
    router.post(`/${kind}/:id/archive`, requireJsonContentType, async (request, response) => {
      emptyActionSchema.parse(request.body);
      const entry = await archiveCatalogEntry(academicActor(request).schoolId, kind, academicIdSchema.parse(request.params.id));
      response.json(successResponse(entry));
    });
  }
  return router;
}
