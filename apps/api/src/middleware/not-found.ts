import type { RequestHandler } from "express";

import { ERROR_CODES } from "../shared/errors/error-codes.js";
import { NotFoundError } from "../shared/errors/http-errors.js";

export const notFoundHandler: RequestHandler = (_request, _response, next) => {
  next(
    new NotFoundError({
      code: ERROR_CODES.ROUTE_NOT_FOUND,
      message: "The requested route was not found.",
    }),
  );
};
