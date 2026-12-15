import type { Request } from "express";

import { env } from "../../../config/env.js";
import { tenantNotFoundError } from "../../schools/school.errors.js";
import { authenticatedContext } from "../sessions/session.middleware.js";
import type { CsrfBindingResolver } from "./csrf.middleware.js";

export function authenticatedCsrfBinding(
  resolveOrigin: (request: Request) => string,
): CsrfBindingResolver {
  return (request) => ({
    audience: resolveOrigin(request),
    sessionId: authenticatedContext(request).sessionId,
  });
}

export function platformCsrfOrigin(): string {
  return env.PLATFORM_APP_ORIGIN;
}

export function publicCsrfOrigin(): string {
  return env.PUBLIC_APP_ORIGIN;
}

export function tenantCsrfOrigin(request: Request): string {
  if (!request.tenant) {
    throw tenantNotFoundError();
  }

  return env.TENANT_APP_ORIGIN_TEMPLATE.replace(
    "{schoolSlug}",
    request.tenant.slug,
  );
}
