import type { RequestHandler } from "express";

import { successResponse } from "../../shared/http/api-response.js";
import { tenantNotFoundError } from "./school.errors.js";

export const getCurrentSchoolController: RequestHandler = (
  request,
  response,
  next,
) => {
  if (!request.tenant) {
    next(tenantNotFoundError());
    return;
  }

  response.status(200).json(successResponse(request.tenant));
};
