import { Router, type RequestHandler } from "express";

import { getCurrentSchoolController } from "./school.controller.js";

export function createSchoolRouter(authenticate: RequestHandler): Router {
  const router = Router();

  router.get("/tenant", authenticate, getCurrentSchoolController);

  return router;
}
