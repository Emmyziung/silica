import { Router, type RequestHandler } from "express";

import { createCsrfProtection } from "../auth/csrf/csrf.middleware.js";
import { authenticatedCsrfBinding, tenantCsrfOrigin } from "../auth/csrf/csrf-origin.js";
import { requireRoles } from "../auth/sessions/session.middleware.js";
import { createAcademicCatalogRouter } from "./catalog/academic-catalog.routes.js";
import { createAcademicPeriodRouter } from "./periods/academic-period.routes.js";

export function createAcademicRouter(authenticate: RequestHandler): Router {
  const router = Router();
  router.use("/academic", authenticate, requireRoles("SCHOOL_ADMIN"),
    createCsrfProtection(authenticatedCsrfBinding(tenantCsrfOrigin)),
    createAcademicPeriodRouter(), createAcademicCatalogRouter());
  return router;
}
