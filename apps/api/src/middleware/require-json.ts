import type { RequestHandler } from "express";

import { UnsupportedMediaTypeError } from "../shared/errors/http-errors.js";

export const requireJsonContentType: RequestHandler = (
  request,
  _response,
  next,
) => {
  if (request.is("application/json") !== "application/json") {
    next(new UnsupportedMediaTypeError());
    return;
  }

  next();
};
