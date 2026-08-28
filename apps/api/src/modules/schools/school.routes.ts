import { Router } from "express";

import { getCurrentSchoolController } from "./school.controller.js";

export const schoolRouter = Router();

schoolRouter.get("/tenant", getCurrentSchoolController);
