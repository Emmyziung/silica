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
