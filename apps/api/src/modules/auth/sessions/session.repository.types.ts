import type { Prisma } from "../../../generated/prisma/client.js";
import type {
  AuthenticationMfaMethod,
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../../generated/prisma/enums.js";
import type { SessionRevocationReason } from "./session.constants.js";
import type {
  AuthenticatedRequestContext,
  SessionSummary,
} from "./session.types.js";

export interface CreateSessionRecordInput {
  id: string;
  userId: string;
  schoolId: string | null;
  role: UserRole;
  tokenDigest: Buffer;
  createdAt: Date;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
  passwordAuthenticatedAt: Date;
  mfaAuthenticatedAt: Date | null;
  mfaMethod: AuthenticationMfaMethod | null;
}

export interface ResolveSessionInput {
  tokenDigest: Buffer;
  schoolId: string | null;
  resolvedAt: Date;
}

export interface RevokeOwnedSessionInput {
  context: AuthenticatedRequestContext;
  targetSessionId: string;
  revokedAt: Date;
  reason: SessionRevocationReason;
}

export interface SessionRepository {
  create(
    input: CreateSessionRecordInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<void>;
  resolve(input: ResolveSessionInput): Promise<AuthenticatedRequestContext | null>;
  listOwned(
    context: AuthenticatedRequestContext,
    listedAt: Date,
  ): Promise<SessionSummary[]>;
  revokeOwned(input: RevokeOwnedSessionInput): Promise<boolean>;
  revokeAllOwned(
    context: AuthenticatedRequestContext,
    revokedAt: Date,
  ): Promise<number>;
  rotate(
    current: AuthenticatedRequestContext,
    replacement: CreateSessionRecordInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<void>;
}

export interface LockedSubjectRow {
  role: UserRole;
  schoolId: string | null;
  status: UserStatus;
}

export interface LockedSessionRow {
  id: string;
  userId: string;
  schoolId: string | null;
  role: UserRole;
  userRole: UserRole;
  userStatus: UserStatus;
  schoolStatus: SchoolStatus | null;
  lastActivityAt: Date;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
  passwordAuthenticatedAt: Date;
  mfaAuthenticatedAt: Date | null;
  mfaMethod: AuthenticationMfaMethod | null;
  revokedAt: Date | null;
  passkeyCount: number;
  hasConfirmedTotp: boolean;
}

export type SessionIdentity = Pick<
  LockedSessionRow,
  "id" | "schoolId" | "userId"
>;
