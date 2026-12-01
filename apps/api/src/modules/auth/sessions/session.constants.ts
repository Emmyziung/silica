import type { UserRole } from "../../../generated/prisma/enums.js";

export const PRODUCTION_SESSION_COOKIE_NAME = "__Host-silica.sid";
export const DEVELOPMENT_SESSION_COOKIE_NAME = "silica.sid";

export function sessionCookieName(nodeEnvironment: string): string {
  return nodeEnvironment === "production"
    ? PRODUCTION_SESSION_COOKIE_NAME
    : DEVELOPMENT_SESSION_COOKIE_NAME;
}

export const MAXIMUM_ACTIVE_SESSIONS_PER_USER = 5;

export const SESSION_IDLE_LIFETIME_MILLISECONDS = Object.freeze({
  PLATFORM_ADMIN: 30 * 60_000,
  SCHOOL_ADMIN: 30 * 60_000,
  TEACHER: 60 * 60_000,
  STUDENT: 60 * 60_000,
  GUARDIAN: 60 * 60_000,
} satisfies Record<UserRole, number>);

export const SESSION_ABSOLUTE_LIFETIME_MILLISECONDS = Object.freeze({
  PLATFORM_ADMIN: 8 * 60 * 60_000,
  SCHOOL_ADMIN: 8 * 60 * 60_000,
  TEACHER: 12 * 60 * 60_000,
  STUDENT: 12 * 60 * 60_000,
  GUARDIAN: 12 * 60 * 60_000,
} satisfies Record<UserRole, number>);

export const SESSION_REVOCATION_REASONS = Object.freeze({
  EXPIRED: "EXPIRED",
  LOGOUT: "LOGOUT",
  LOGOUT_ALL: "LOGOUT_ALL",
  MAXIMUM_ACTIVE_SESSIONS: "MAXIMUM_ACTIVE_SESSIONS",
  PASSWORD_RESET: "PASSWORD_RESET",
  ROTATED: "ROTATED",
  SECURITY_STATE_CHANGED: "SECURITY_STATE_CHANGED",
  SECURITY_CREDENTIAL_CHANGED: "SECURITY_CREDENTIAL_CHANGED",
} as const);

export type SessionRevocationReason =
  (typeof SESSION_REVOCATION_REASONS)[keyof typeof SESSION_REVOCATION_REASONS];
