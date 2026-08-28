import type { TenantContext } from "../modules/schools/school.types.js";

declare global {
  namespace Express {
    interface Request {
      tenant?: TenantContext;
    }
  }
}

export {};
