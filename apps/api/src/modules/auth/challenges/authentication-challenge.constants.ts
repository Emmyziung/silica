import {
  AuthenticationChallengePurpose,
  AuthenticationFlowPurpose,
} from "../../../generated/prisma/enums.js";

export const AUTHENTICATION_CHALLENGE_MAX_ATTEMPTS = 5;
export const EMAIL_OWNERSHIP_CODE_DIGITS = 8;

export const AUTHENTICATION_CHALLENGE_LIFETIME_MILLISECONDS = Object.freeze({
  SCHOOL_EMAIL_VERIFICATION: 24 * 60 * 60_000,
  ACCOUNT_ACTIVATION: 24 * 60 * 60_000,
  PASSWORD_RECOVERY: 15 * 60_000,
  EMAIL_CHANGE_CURRENT: 10 * 60_000,
  EMAIL_CHANGE_NEW: 10 * 60_000,
  WEBAUTHN_REGISTRATION: 5 * 60_000,
  WEBAUTHN_AUTHENTICATION: 5 * 60_000,
  PLATFORM_BOOTSTRAP: 15 * 60_000,
} satisfies Record<AuthenticationChallengePurpose, number>);

export const EMAIL_OWNERSHIP_CODE_PURPOSES = new Set<AuthenticationChallengePurpose>([
  AuthenticationChallengePurpose.EMAIL_CHANGE_CURRENT,
  AuthenticationChallengePurpose.EMAIL_CHANGE_NEW,
]);

export const TOKEN_CHALLENGE_PURPOSES = new Set<AuthenticationChallengePurpose>([
  AuthenticationChallengePurpose.SCHOOL_EMAIL_VERIFICATION,
  AuthenticationChallengePurpose.ACCOUNT_ACTIVATION,
  AuthenticationChallengePurpose.PASSWORD_RECOVERY,
  AuthenticationChallengePurpose.WEBAUTHN_REGISTRATION,
  AuthenticationChallengePurpose.WEBAUTHN_AUTHENTICATION,
  AuthenticationChallengePurpose.PLATFORM_BOOTSTRAP,
]);

const ALLOWED_FLOW_PURPOSES = Object.freeze({
  SCHOOL_EMAIL_VERIFICATION: new Set<AuthenticationFlowPurpose>([
    AuthenticationFlowPurpose.SCHOOL_REGISTRATION,
  ]),
  ACCOUNT_ACTIVATION: new Set<AuthenticationFlowPurpose>([
    AuthenticationFlowPurpose.ACCOUNT_ACTIVATION,
  ]),
  PASSWORD_RECOVERY: new Set<AuthenticationFlowPurpose>([
    AuthenticationFlowPurpose.ACCOUNT_RECOVERY,
  ]),
  EMAIL_CHANGE_CURRENT: new Set<AuthenticationFlowPurpose>([
    AuthenticationFlowPurpose.EMAIL_CHANGE,
  ]),
  EMAIL_CHANGE_NEW: new Set<AuthenticationFlowPurpose>([
    AuthenticationFlowPurpose.EMAIL_CHANGE,
  ]),
  WEBAUTHN_REGISTRATION: new Set<AuthenticationFlowPurpose>([
    AuthenticationFlowPurpose.MFA_ENROLLMENT,
    AuthenticationFlowPurpose.PLATFORM_BOOTSTRAP,
  ]),
  WEBAUTHN_AUTHENTICATION: new Set<AuthenticationFlowPurpose>([
    AuthenticationFlowPurpose.LOGIN,
    AuthenticationFlowPurpose.STEP_UP,
    AuthenticationFlowPurpose.ACCOUNT_RECOVERY,
    AuthenticationFlowPurpose.PLATFORM_BOOTSTRAP,
  ]),
  PLATFORM_BOOTSTRAP: new Set<AuthenticationFlowPurpose>([
    AuthenticationFlowPurpose.PLATFORM_BOOTSTRAP,
  ]),
} satisfies Record<
  AuthenticationChallengePurpose,
  ReadonlySet<AuthenticationFlowPurpose>
>);

export function challengePurposeMatchesFlow(
  challengePurpose: AuthenticationChallengePurpose,
  flowPurpose: AuthenticationFlowPurpose,
): boolean {
  return ALLOWED_FLOW_PURPOSES[challengePurpose].has(flowPurpose);
}
