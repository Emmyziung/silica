import type { AuthenticationFlowPurpose } from "../../../generated/prisma/enums.js";

export const AUTHENTICATION_FLOW_MAX_ATTEMPTS = 5;

export const AUTHENTICATION_FLOW_LIFETIME_MILLISECONDS = Object.freeze({
  SCHOOL_REGISTRATION: 24 * 60 * 60_000,
  ACCOUNT_ACTIVATION: 24 * 60 * 60_000,
  LOGIN: 5 * 60_000,
  STEP_UP: 5 * 60_000,
  MFA_ENROLLMENT: 5 * 60_000,
  ACCOUNT_RECOVERY: 15 * 60_000,
  EMAIL_CHANGE: 10 * 60_000,
  PLATFORM_BOOTSTRAP: 15 * 60_000,
} satisfies Record<AuthenticationFlowPurpose, number>);
