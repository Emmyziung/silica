import type { RequestHandler } from "express";
import { notFoundHandler } from "./not-found.js";

export function requireApplicationOrigin(origin: string): RequestHandler {
  return (request, response, next) => {
    // Express consults forwarded host and protocol only for a trusted proxy.
    if (`${request.protocol}://${request.host?.toLowerCase()}` !== origin) {
      notFoundHandler(request, response, next);
      return;
    }
    next();
  };
}
