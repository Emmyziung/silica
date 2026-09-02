import type { TenantContext } from "../modules/schools/school.types.js";
import type { AuthenticatedRequestContext } from "../modules/auth/sessions/session.types.js";

declare global {
  namespace Express {
    interface Request {
      auth?: AuthenticatedRequestContext;
      csrf?: Readonly<{ verified: true }>;
      tenant?: TenantContext;
    }
  }
}

export {};
