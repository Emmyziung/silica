import type {
  AuthenticationMfaMethod,
  UserRole,
} from "../../../generated/prisma/enums.js";

export interface AuthenticatedRequestContext {
  readonly sessionId: string;
  readonly userId: string;
  readonly schoolId: string | null;
  readonly role: UserRole;
  readonly passwordAuthenticatedAt: string;
  readonly mfaAuthenticatedAt: string | null;
  readonly mfaMethod: AuthenticationMfaMethod | null;
}

export interface IssuedSession {
  readonly absoluteExpiresAt: string;
  readonly context: AuthenticatedRequestContext;
  readonly idleExpiresAt: string;
  readonly token: string;
}

export interface SessionSummary {
  readonly id: string;
  readonly createdAt: Date;
  readonly lastActivityAt: Date;
  readonly idleExpiresAt: Date;
  readonly absoluteExpiresAt: Date;
  readonly current: boolean;
}
