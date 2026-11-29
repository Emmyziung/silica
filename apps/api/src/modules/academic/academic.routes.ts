import { Router, type RequestHandler } from "express";

import { createCsrfProtection } from "../auth/csrf/csrf.middleware.js";
import { authenticatedCsrfBinding, tenantCsrfOrigin } from "../auth/csrf/csrf-origin.js";
import { requireRoles } from "../auth/sessions/session.middleware.js";
import { createAcademicAssignmentRouter } from "./assignments/academic-assignment.routes.js";
import { createAcademicAuditRouter } from "./audit/academic-audit.routes.js";
import { createAcademicCatalogRouter } from "./catalog/academic-catalog.routes.js";
import { createAcademicCreditRouter } from "./credits/academic-credit.routes.js";
import { createAcademicEnrollmentRouter } from "./enrollments/academic-enrollment.routes.js";
import { createAcademicGradingRouter } from "./grading/academic-grading.routes.js";
import { createAcademicPeriodRouter } from "./periods/academic-period.routes.js";
import { createAcademicStaffRouter } from "./staff/academic-staff.routes.js";
import { createAcademicStudentRouter } from "./students/academic-student.routes.js";

export function createAcademicRouter(authenticate: RequestHandler): Router {
  const router = Router();
  router.use("/academic", authenticate, requireRoles("SCHOOL_ADMIN"),
    createCsrfProtection(authenticatedCsrfBinding(tenantCsrfOrigin)),
    createAcademicPeriodRouter(), createAcademicCatalogRouter(), createAcademicAuditRouter(),
    createAcademicStaffRouter(), createAcademicAssignmentRouter(),
    createAcademicStudentRouter(), createAcademicEnrollmentRouter(), createAcademicGradingRouter(), createAcademicCreditRouter());
  return router;
}
