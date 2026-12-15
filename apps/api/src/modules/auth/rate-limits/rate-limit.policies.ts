const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export interface RateLimitPolicy {
  name: string;
  limit: number;
  windowMs: number;
  delayFromAttempt?: number;
}

export const authRatePolicies = {
  loginIp: { name: "auth.login.ip", limit: 30, windowMs: 15 * MINUTE },
  loginAccount: { name: "auth.login.account", limit: 5, windowMs: 15 * MINUTE, delayFromAttempt: 3 },
  recoveryIp: { name: "auth.recovery.ip", limit: 20, windowMs: HOUR },
  recoveryAccount: { name: "auth.recovery.account", limit: 3, windowMs: HOUR, delayFromAttempt: 2 },
  registrationHour: { name: "auth.registration.ip.hour", limit: 3, windowMs: HOUR },
  registrationDay: { name: "auth.registration.ip.day", limit: 10, windowMs: DAY },
} satisfies Record<string, RateLimitPolicy>;

export const protectedRatePolicies = {
  ACADEMIC_IMPORT: [
    { name: "protected.academic_import.actor", limit: 600, windowMs: MINUTE },
    { name: "protected.academic_import.school", limit: 3_000, windowMs: MINUTE },
  ],
  RESULT_WRITE: [
    { name: "protected.results.actor", limit: 120, windowMs: MINUTE },
    { name: "protected.results.school", limit: 1_200, windowMs: MINUTE },
  ],
  AUDIT_READ: [
    { name: "protected.audit.actor", limit: 60, windowMs: MINUTE },
    { name: "protected.audit.school", limit: 600, windowMs: MINUTE },
  ],
  INVITATION: [
    { name: "protected.invitations.actor", limit: 30, windowMs: HOUR },
    { name: "protected.invitations.school", limit: 150, windowMs: HOUR },
  ],
  REPORT_CARD_NOTICE: [
    { name: "protected.report_card_notices.actor", limit: 30, windowMs: HOUR },
    { name: "protected.report_card_notices.school", limit: 150, windowMs: HOUR },
  ],
  PLATFORM_ACTION: [
    { name: "protected.platform.actor", limit: 30, windowMs: MINUTE },
    { name: "protected.platform.total", limit: 120, windowMs: MINUTE },
  ],
  BILLING_WRITE: [
    { name: "protected.billing.actor", limit: 20, windowMs: MINUTE },
    { name: "protected.billing.school", limit: 80, windowMs: MINUTE },
  ],
} satisfies Record<string, [RateLimitPolicy, RateLimitPolicy]>;

export type ProtectedOperation = keyof typeof protectedRatePolicies;
