import type { Request } from "express";

import { env } from "../../../config/env.js";
import { tenantNotFoundError } from "../../schools/school.errors.js";

export function platformCsrfOrigin(): string {
  return env.PLATFORM_APP_ORIGIN;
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
