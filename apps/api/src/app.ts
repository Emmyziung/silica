import express, {
  type Express,
  type Request,
  type RequestHandler,
  type Response,
} from "express";

import { env } from "./config/env.js";
import { auditAuthorizationDenials } from "./middleware/audit-authorization.js";
import { browserSecurityHeaders, disableApiCaching, requireHttps, strictTransportSecurity } from "./middleware/browser-security.js";
import { errorHandler } from "./middleware/error-handler.js";
import { notFoundHandler } from "./middleware/not-found.js";
import { requestLogger } from "./middleware/request-logger.js";
import { createTenantAvailability, createTenantResolver } from "./middleware/resolve-tenant.js";
import { createProxyTrust, validateForwardedHeaders } from "./middleware/trusted-proxy.js";
import { createAcademicOperationsRouter } from "./modules/academic/operations/academic-operations.routes.js";
import { createAcademicImportRouter } from "./modules/academic/imports/academic-import.routes.js";
import { createAcademicRouter } from "./modules/academic/academic.routes.js";
import { createPlatformAcademicCreditRouter } from "./modules/academic/credits/academic-credit.routes.js";
import { createActiveAcademicTermRouter } from "./modules/academic/periods/academic-period.routes.js";
import { createAcademicResultRouter } from "./modules/academic/results/academic-result.routes.js";
import { createAcademicReportCardRouter } from "./modules/academic/report-cards/report-card.routes.js";
import { createGuardianRouter, createStudentResultRouter } from "./modules/academic/students/academic-guardian.routes.js";
import { billingConfiguration, type BillingConfiguration } from "./modules/billing/billing-config.js";
import { createOperatorBillingRouter, createSchoolBillingRouter } from "./modules/billing/billing.routes.js";
import { createPaystackWebhookRouter } from "./modules/billing/billing-webhooks.js";
import { createPostmarkWebhookRouter } from "./modules/email/postmark-webhook.routes.js";
import { createCsrfTokenController } from "./modules/auth/csrf/csrf.controller.js";
import { createCredentialRouter } from "./modules/auth/credentials/credential.routes.js";
import {
  platformCsrfOrigin,
  publicCsrfOrigin,
  tenantCsrfOrigin,
} from "./modules/auth/csrf/csrf-origin.js";
import { csrfBindingForOrigin } from "./modules/auth/login/login.controller.js";
import { createLoginRouter } from "./modules/auth/login/login.routes.js";
import {
  createAuthenticatedMfaRouter,
  createPreauthenticationMfaRouter,
} from "./modules/auth/mfa/mfa.routes.js";
import { createAuthRateLimits } from "./modules/auth/rate-limits/rate-limit.middleware.js";
import type { RateLimitService } from "./modules/auth/rate-limits/rate-limit.service.js";
import { createAdministratorRecoveryRouter } from "./modules/auth/recovery/administrator-recovery.routes.js";
import { createPasswordResetRouter } from "./modules/auth/recovery/password-reset.routes.js";
import { platformRecoveryScope, tenantRecoveryScope } from "./modules/auth/recovery/recovery-request.controller.js";
import { createRecoveryRequestRouter } from "./modules/auth/recovery/recovery-request.routes.js";
import { createSessionRouter } from "./modules/auth/sessions/session.routes.js";
import { boundaryAuditService, type BoundaryAuditor } from "./modules/auth/security-audit/boundary-audit.js";
import {
  createSessionAuthentication,
  platformSessionSchool,
  tenantSessionSchool,
} from "./modules/auth/sessions/session.middleware.js";
import { createRegistrationRouter } from "./modules/registration/registration.routes.js";
import { requireApplicationOrigin } from "./middleware/require-application-origin.js";
import { createSchoolApprovalRouter } from "./modules/school-approvals/school-approval.routes.js";
import { createPlatformSchoolRouter, createPublicSchoolDecisionRouter } from "./modules/school-approvals/platform-school.routes.js";
import {
  schoolRepository,
  type SchoolRepository,
} from "./modules/schools/school.repository.js";
import { createSchoolRouter } from "./modules/schools/school.routes.js";
import { createSchoolSuspensionRouter } from "./modules/schools/school-suspension.routes.js";
import {
  createAccountActivationRouter,
  createTenantUserRouter,
} from "./modules/tenant-users/tenant-user.routes.js";
import { successResponse } from "./shared/http/api-response.js";

interface AppOptions {
  allowDevelopmentTenantHeader?: boolean;
  authRateLimiter?: Pick<RateLimitService, "check">;
  boundaryAudit?: BoundaryAuditor;
  billing?: BillingConfiguration | null;
  platformAuthentication?: RequestHandler;
  schoolRepository?: SchoolRepository;
  tenantBaseDomain?: string;
  tenantAuthentication?: RequestHandler;
  trustedProxyIps?: readonly string[];
}

export function createApp(options: AppOptions = {}): Express {
  const app = express();
  const isTrustedProxy = createProxyTrust(options.trustedProxyIps ?? env.TRUSTED_PROXY_IPS);
  const boundaryAudit = options.boundaryAudit ?? boundaryAuditService;
  const billing = options.billing === undefined ? billingConfiguration() : options.billing;
  const tenantHost = {
    allowDevelopmentHeader: env.NODE_ENV !== "production" &&
      (options.allowDevelopmentTenantHeader ?? env.NODE_ENV === "development"),
    tenantBaseDomain: options.tenantBaseDomain ?? env.TENANT_BASE_DOMAIN,
  };
  const tenantResolver = createTenantResolver({
    ...tenantHost,
    audit: boundaryAudit,
    schoolRepository: options.schoolRepository ?? schoolRepository,
  });
  const platformAuthentication =
    options.platformAuthentication ??
    createSessionAuthentication(platformSessionSchool, undefined, boundaryAudit);
  const tenantAuthentication =
    options.tenantAuthentication ?? createSessionAuthentication(tenantSessionSchool, undefined, boundaryAudit);
  const publicRouter = express.Router();
  const publicCsrfBinding = csrfBindingForOrigin(publicCsrfOrigin);
  const rateLimits = createAuthRateLimits(options.authRateLimiter);

  publicRouter.get(
    "/csrf-token",
    createCsrfTokenController(publicCsrfBinding),
  );
  publicRouter.use(createRegistrationRouter(publicCsrfOrigin, undefined, rateLimits.registration));
  publicRouter.use(createPublicSchoolDecisionRouter(rateLimits.registration, rateLimits.recoveryProof));

  app.disable("x-powered-by");
  app.set("trust proxy", isTrustedProxy);
  app.use(requestLogger);
  app.use(browserSecurityHeaders);
  app.use("/api/v1", disableApiCaching);
  app.use(validateForwardedHeaders(isTrustedProxy));
  if (env.NODE_ENV === "production") {
    app.use(strictTransportSecurity);
    app.use("/api/v1", requireHttps);
  }

  app.use(
    "/api/v1/webhooks",
    createPostmarkWebhookRouter(undefined, boundaryAudit),
    createPaystackWebhookRouter(billing, boundaryAudit),
    notFoundHandler,
  );
  app.use(express.json({ limit: "100kb", strict: true }));

  app.get("/health", (_request: Request, response: Response) => {
    response.status(200).json(
      successResponse({
        status: "ok",
      }),
    );
  });

  app.use("/api/v1/public", requireApplicationOrigin(publicCsrfOrigin()), publicRouter, notFoundHandler);
  app.use(
    "/api/v1/platform",
    requireApplicationOrigin(platformCsrfOrigin()),
    createLoginRouter({
      resolveOrigin: platformCsrfOrigin,
      resolveSchoolId: platformSessionSchool,
      throttle: rateLimits.login(platformSessionSchool),
    }),
    createRecoveryRequestRouter({
      resolveOrigin: platformCsrfOrigin,
      resolveScope: platformRecoveryScope,
      throttle: rateLimits.recoveryRequest(platformSessionSchool),
    }),
    createAdministratorRecoveryRouter({
      resolveOrigin: platformCsrfOrigin,
      resolveSchoolId: platformSessionSchool,
      throttle: rateLimits.recoveryProof,
    }),
    createPreauthenticationMfaRouter({
      resolveOrigin: platformCsrfOrigin,
      resolveSchoolId: platformSessionSchool,
    }),
    createSessionRouter(platformCsrfOrigin, platformAuthentication),
    createCredentialRouter(platformCsrfOrigin, platformAuthentication),
    createAuthenticatedMfaRouter({
      resolveOrigin: platformCsrfOrigin,
      authenticate: platformAuthentication,
    }),
    createSchoolApprovalRouter(platformCsrfOrigin, platformAuthentication),
    createPlatformSchoolRouter(platformAuthentication),
    createSchoolSuspensionRouter(platformCsrfOrigin, platformAuthentication),
    createPlatformAcademicCreditRouter(platformAuthentication),
    createOperatorBillingRouter(platformAuthentication, billing),
    notFoundHandler,
  );
  app.get("/api/v1/tenant/availability", createTenantAvailability(tenantHost, (slug) => schoolRepository.availabilityBySlug(slug)));
  app.use(
    "/api/v1",
    tenantResolver,
    createLoginRouter({
      resolveOrigin: tenantCsrfOrigin,
      resolveSchoolId: tenantSessionSchool,
      throttle: rateLimits.login(tenantSessionSchool),
    }),
    createRecoveryRequestRouter({
      resolveOrigin: tenantCsrfOrigin,
      resolveScope: tenantRecoveryScope,
      throttle: rateLimits.recoveryRequest(tenantSessionSchool),
    }),
    createAdministratorRecoveryRouter({
      resolveOrigin: tenantCsrfOrigin,
      resolveSchoolId: tenantSessionSchool,
      throttle: rateLimits.recoveryProof,
    }),
    createPasswordResetRouter({
      resolveOrigin: tenantCsrfOrigin,
      resolveSchoolId: tenantSessionSchool,
      throttle: rateLimits.recoveryProof,
    }),
    createPreauthenticationMfaRouter({
      resolveOrigin: tenantCsrfOrigin,
      resolveSchoolId: tenantSessionSchool,
    }),
    createAccountActivationRouter(tenantCsrfOrigin),
    createSessionRouter(tenantCsrfOrigin, tenantAuthentication),
    createCredentialRouter(tenantCsrfOrigin, tenantAuthentication),
    createAuthenticatedMfaRouter({
      resolveOrigin: tenantCsrfOrigin,
      authenticate: tenantAuthentication,
    }),
    createTenantUserRouter(tenantCsrfOrigin, tenantAuthentication),
    createGuardianRouter(tenantAuthentication),
    createStudentResultRouter(tenantAuthentication),
    createAcademicResultRouter(tenantAuthentication),
    createAcademicReportCardRouter(tenantAuthentication),
    createActiveAcademicTermRouter(tenantAuthentication),
    createSchoolBillingRouter(tenantAuthentication, billing),
    createAcademicImportRouter(tenantAuthentication),
    createAcademicOperationsRouter(tenantAuthentication),
    createAcademicRouter(tenantAuthentication),
    createSchoolRouter(tenantAuthentication),
  );

  app.use(notFoundHandler);
  app.use(auditAuthorizationDenials(boundaryAudit));
  app.use(errorHandler);

  return app;
}
