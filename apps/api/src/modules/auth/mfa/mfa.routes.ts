import type { Request, RequestHandler } from "express";
import { Router } from "express";

import { UserRole } from "../../../generated/prisma/enums.js";
import { requireJsonContentType } from "../../../middleware/require-json.js";
import { createCsrfProtection } from "../csrf/csrf.middleware.js";
import {
  createBeginFactorEnrollmentController,
  createListFactorsController,
  createRegenerateRecoveryCodesController,
  createRemovePasskeyController,
  createRemoveTotpController,
} from "../factors/factor-management.controller.js";
import { csrfBindingForOrigin } from "../login/login.controller.js";
import {
  createPasskeyAuthenticationOptionsController,
  createPasskeyAuthenticationVerificationController,
  createPasskeyRegistrationOptionsController,
  createPasskeyRegistrationVerificationController,
} from "../passkeys/passkey.controller.js";
import { createRecoveryCodeVerificationController } from "../recovery-codes/recovery-code.controller.js";
import {
  authenticatedContext,
  requireRoles,
  type SessionSchoolResolver,
} from "../sessions/session.middleware.js";
import {
  createStepUpController,
} from "../step-up/step-up.controller.js";
import {
  createTotpEnrollmentConfirmationController,
  createTotpEnrollmentController,
  createTotpVerificationController,
} from "../totp/totp.controller.js";

type OriginResolver = (request: Request) => string;

const noAuthenticationContext = () => null;

function authenticatedCsrfBinding(resolveOrigin: OriginResolver) {
  return (request: Request) => ({
    audience: resolveOrigin(request),
    sessionId: authenticatedContext(request).sessionId,
  });
}

export function createPreauthenticationMfaRouter(options: {
  resolveOrigin: OriginResolver;
  resolveSchoolId: SessionSchoolResolver;
}): Router {
  const router = Router();
  const csrf = createCsrfProtection(
    csrfBindingForOrigin(options.resolveOrigin),
  );
  const boundary: RequestHandler[] = [csrf, requireJsonContentType];

  router.post(
    "/auth/mfa/passkeys/registration/options",
    ...boundary,
    createPasskeyRegistrationOptionsController(
      options.resolveSchoolId,
      noAuthenticationContext,
      options.resolveOrigin,
    ),
  );
  router.post(
    "/auth/mfa/passkeys/registration/verify",
    ...boundary,
    createPasskeyRegistrationVerificationController(
      options.resolveSchoolId,
      noAuthenticationContext,
      options.resolveOrigin,
    ),
  );
  router.post(
    "/auth/mfa/passkeys/authentication/options",
    ...boundary,
    createPasskeyAuthenticationOptionsController(
      options.resolveSchoolId,
      noAuthenticationContext,
      options.resolveOrigin,
    ),
  );
  router.post(
    "/auth/mfa/passkeys/authentication/verify",
    ...boundary,
    createPasskeyAuthenticationVerificationController(
      options.resolveSchoolId,
      noAuthenticationContext,
      options.resolveOrigin,
    ),
  );
  router.post(
    "/auth/mfa/totp/enrollment",
    ...boundary,
    createTotpEnrollmentController(
      options.resolveSchoolId,
      noAuthenticationContext,
    ),
  );
  router.post(
    "/auth/mfa/totp/enrollment/confirm",
    ...boundary,
    createTotpEnrollmentConfirmationController(
      options.resolveSchoolId,
      noAuthenticationContext,
      options.resolveOrigin,
    ),
  );
  router.post(
    "/auth/mfa/totp/verify",
    ...boundary,
    createTotpVerificationController(
      options.resolveSchoolId,
      noAuthenticationContext,
      options.resolveOrigin,
    ),
  );
  router.post(
    "/auth/mfa/recovery-code/verify",
    ...boundary,
    createRecoveryCodeVerificationController(
      options.resolveSchoolId,
      noAuthenticationContext,
      options.resolveOrigin,
    ),
  );

  return router;
}

export function createAuthenticatedMfaRouter(options: {
  resolveOrigin: OriginResolver;
  authenticate: RequestHandler;
}): Router {
  const router = Router();
  const csrf = createCsrfProtection(authenticatedCsrfBinding(options.resolveOrigin));
  const administrators = requireRoles(
    UserRole.PLATFORM_ADMIN,
    UserRole.SCHOOL_ADMIN,
  );
  const protectedJson: RequestHandler[] = [
    options.authenticate,
    csrf,
    requireJsonContentType,
    administrators,
  ];
  const resolveContext = (request: Request) => authenticatedContext(request);
  const resolveSchool = (request: Request) => authenticatedContext(request).schoolId;

  router.get(
    "/auth/factors",
    options.authenticate,
    administrators,
    createListFactorsController(),
  );
  router.post(
    "/auth/step-up",
    ...protectedJson,
    createStepUpController(),
  );
  router.post(
    "/auth/step-up/passkey/options",
    ...protectedJson,
    createPasskeyAuthenticationOptionsController(
      resolveSchool,
      resolveContext,
      options.resolveOrigin,
    ),
  );
  router.post(
    "/auth/step-up/passkey/verify",
    ...protectedJson,
    createPasskeyAuthenticationVerificationController(
      resolveSchool,
      resolveContext,
      options.resolveOrigin,
    ),
  );
  router.post(
    "/auth/step-up/totp/verify",
    ...protectedJson,
    createTotpVerificationController(
      resolveSchool,
      resolveContext,
      options.resolveOrigin,
    ),
  );
  router.post(
    "/auth/step-up/recovery-code/verify",
    ...protectedJson,
    createRecoveryCodeVerificationController(
      resolveSchool,
      resolveContext,
      options.resolveOrigin,
    ),
  );
  router.post(
    "/auth/factors/enrollment",
    ...protectedJson,
    createBeginFactorEnrollmentController(),
  );
  router.post(
    "/auth/factors/passkeys/registration/options",
    ...protectedJson,
    createPasskeyRegistrationOptionsController(
      resolveSchool,
      resolveContext,
      options.resolveOrigin,
    ),
  );
  router.post(
    "/auth/factors/passkeys/registration/verify",
    ...protectedJson,
    createPasskeyRegistrationVerificationController(
      resolveSchool,
      resolveContext,
      options.resolveOrigin,
    ),
  );
  router.post(
    "/auth/factors/totp/enrollment",
    ...protectedJson,
    createTotpEnrollmentController(resolveSchool, resolveContext),
  );
  router.post(
    "/auth/factors/totp/enrollment/confirm",
    ...protectedJson,
    createTotpEnrollmentConfirmationController(
      resolveSchool,
      resolveContext,
      options.resolveOrigin,
    ),
  );
  router.delete(
    "/auth/factors/passkeys/:passkeyId",
    options.authenticate,
    csrf,
    administrators,
    createRemovePasskeyController(options.resolveOrigin),
  );
  router.delete(
    "/auth/factors/totp",
    options.authenticate,
    csrf,
    administrators,
    createRemoveTotpController(options.resolveOrigin),
  );
  router.post(
    "/auth/factors/recovery-codes/regenerate",
    ...protectedJson,
    createRegenerateRecoveryCodesController(options.resolveOrigin),
  );

  return router;
}
