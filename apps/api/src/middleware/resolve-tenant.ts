import type { Request, RequestHandler } from "express";

import { auditBoundaryDenial, type BoundaryAuditor } from "../modules/auth/security-audit/boundary-audit.js";
import { tenantNotFoundError } from "../modules/schools/school.errors.js";
import type { SchoolRepository } from "../modules/schools/school.repository.js";
import { schoolSlugSchema } from "../modules/schools/school.schema.js";
import { successResponse } from "../shared/http/api-response.js";

export const DEVELOPMENT_TENANT_HEADER = "x-school-slug";

interface TenantResolverOptions {
  audit?: BoundaryAuditor;
  allowDevelopmentHeader: boolean;
  schoolRepository: SchoolRepository;
  tenantBaseDomain: string | undefined;
}

function slugFromDevelopmentHeader(
  request: Request,
  allowDevelopmentHeader: boolean,
): string | undefined {
  if (!allowDevelopmentHeader) {
    return undefined;
  }

  const result = schoolSlugSchema.safeParse(
    request.headers[DEVELOPMENT_TENANT_HEADER],
  );

  return result.success ? result.data : undefined;
}

function slugFromTenantHostname(
  request: Request,
  tenantBaseDomain: string | undefined,
): string | undefined {
  if (!tenantBaseDomain) {
    return undefined;
  }

  const hostname = request.hostname.toLowerCase().replace(/\.$/u, "");
  const suffix = `.${tenantBaseDomain}`;

  if (!hostname.endsWith(suffix)) {
    return undefined;
  }

  const candidate = hostname.slice(0, -suffix.length);

  if (candidate.includes(".")) {
    return undefined;
  }

  const result = schoolSlugSchema.safeParse(candidate);

  return result.success ? result.data : undefined;
}

export function createTenantAvailability(options: Pick<TenantResolverOptions, "allowDevelopmentHeader" | "tenantBaseDomain">,
  lookup: (slug: string) => Promise<"ACTIVE" | "SUSPENDED" | null>): RequestHandler {
  return async (request, response) => {
    const slug = slugFromDevelopmentHeader(request, options.allowDevelopmentHeader) ?? slugFromTenantHostname(request, options.tenantBaseDomain);
    const status = slug ? await lookup(slug) : null;
    if (!status) throw tenantNotFoundError();
    response.json(successResponse({ status }));
  };
}

export function createTenantResolver({
  allowDevelopmentHeader,
  audit,
  schoolRepository,
  tenantBaseDomain,
}: TenantResolverOptions): RequestHandler {
  return async (request, _response, next) => {
    try {
      const slug =
        slugFromDevelopmentHeader(request, allowDevelopmentHeader) ??
        slugFromTenantHostname(request, tenantBaseDomain);

      if (!slug) {
        await auditBoundaryDenial(audit, request, "tenant_unresolved");
        next(tenantNotFoundError());
        return;
      }

      const school = await schoolRepository.findActiveBySlug(slug);

      if (!school) {
        await auditBoundaryDenial(audit, request, "tenant_unavailable");
        next(tenantNotFoundError());
        return;
      }

      request.tenant = Object.freeze({ ...school });
      request.log = request.log.child({ tenantId: school.id });
      next();
    } catch (error: unknown) {
      next(error);
    }
  };
}
