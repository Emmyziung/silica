import { randomUUID } from "node:crypto";

import { z } from "zod";

import type { Prisma } from "../../../generated/prisma/client.js";
import {
  AuthenticationMfaMethod,
  UserRole,
} from "../../../generated/prisma/enums.js";
import {
  digestOpaqueToken,
  generateOpaqueToken,
  InvalidOpaqueTokenError,
  parseOpaqueToken,
} from "../../../shared/crypto/opaque-token.js";
import {
  SESSION_ABSOLUTE_LIFETIME_MILLISECONDS,
  SESSION_IDLE_LIFETIME_MILLISECONDS,
  SESSION_REVOCATION_REASONS,
} from "./session.constants.js";
import { SessionNotFoundError } from "./session.errors.js";
import {
  sessionRepository,
  type CreateSessionRecordInput,
  type SessionRepository,
} from "./session.repository.js";
import type {
  AuthenticatedRequestContext,
  IssuedSession,
  SessionSummary,
} from "./session.types.js";

const MAXIMUM_RECENT_AUTHENTICATION_MILLISECONDS = 10 * 60_000;
const MAXIMUM_CLOCK_LEEWAY_MILLISECONDS = 30_000;

const issuanceSchema = z
  .object({
    userId: z.uuid(),
    schoolId: z.uuid().nullable(),
    role: z.enum(UserRole),
    passwordAuthenticatedAt: z.date(),
    mfaAuthenticatedAt: z.date().nullable(),
    mfaMethod: z.enum(AuthenticationMfaMethod).nullable(),
  })
  .strict();

interface SessionServiceDependencies {
  generateId: () => string;
  generateToken: () => string;
  now: () => Date;
  repository: SessionRepository;
}

const defaultDependencies: SessionServiceDependencies = {
  generateId: randomUUID,
  generateToken: generateOpaqueToken,
  now: () => new Date(),
  repository: sessionRepository,
};

function authenticationTimeIsRecent(authenticatedAt: Date, now: Date): boolean {
  const age = now.getTime() - authenticatedAt.getTime();

  return (
    age >= -MAXIMUM_CLOCK_LEEWAY_MILLISECONDS &&
    age <= MAXIMUM_RECENT_AUTHENTICATION_MILLISECONDS
  );
}

function assertAuthenticationTimes(
  passwordAuthenticatedAt: Date,
  mfaAuthenticatedAt: Date | null,
  mfaMethod: AuthenticationMfaMethod | null,
  issuedAt: Date,
): void {
  if (!authenticationTimeIsRecent(passwordAuthenticatedAt, issuedAt)) {
    throw new Error("Session issuance requires recent password authentication.");
  }

  if (
    (mfaAuthenticatedAt === null) !== (mfaMethod === null) ||
    mfaAuthenticatedAt !== null &&
    (!authenticationTimeIsRecent(mfaAuthenticatedAt, issuedAt) ||
      mfaAuthenticatedAt < passwordAuthenticatedAt)
  ) {
    throw new Error("Session issuance received invalid MFA authentication time.");
  }
}

function assertRoleMfaMethod(
  role: UserRole,
  mfaMethod: AuthenticationMfaMethod | null,
): void {
  const valid = role === UserRole.PLATFORM_ADMIN
    ? mfaMethod === AuthenticationMfaMethod.PASSKEY ||
      mfaMethod === AuthenticationMfaMethod.RECOVERY_CODE
    : role === UserRole.SCHOOL_ADMIN
      ? mfaMethod !== null
      : mfaMethod === null;

  if (!valid) {
    throw new Error("Session issuance received an invalid role MFA method.");
  }
}

function freezeContext(
  context: AuthenticatedRequestContext,
): AuthenticatedRequestContext {
  return Object.freeze({ ...context });
}

export class SessionService {
  constructor(
    private readonly dependencies: SessionServiceDependencies =
      defaultDependencies,
  ) {}

  async issue(
    input: unknown,
    transaction?: Prisma.TransactionClient,
  ): Promise<IssuedSession> {
    const issuance = issuanceSchema.parse(input);
    const issuedAt = this.dependencies.now();
    const prepared = this.prepareSession(issuance, issuedAt);

    await this.dependencies.repository.create(prepared.record, transaction);

    return Object.freeze({
      absoluteExpiresAt: prepared.record.absoluteExpiresAt.toISOString(),
      context: prepared.context,
      idleExpiresAt: prepared.record.idleExpiresAt.toISOString(),
      token: prepared.token,
    });
  }

  async resolve(
    candidateToken: unknown,
    schoolId: string | null,
  ): Promise<AuthenticatedRequestContext | null> {
    try {
      const token = parseOpaqueToken(candidateToken);
      const context = await this.dependencies.repository.resolve({
        tokenDigest: digestOpaqueToken(token),
        schoolId,
        resolvedAt: this.dependencies.now(),
      });

      return context ? freezeContext(context) : null;
    } catch (error: unknown) {
      if (error instanceof InvalidOpaqueTokenError) {
        return null;
      }

      throw error;
    }
  }

  async listOwned(
    context: AuthenticatedRequestContext,
  ): Promise<readonly SessionSummary[]> {
    const sessions = await this.dependencies.repository.listOwned(
      context,
      this.dependencies.now(),
    );

    return Object.freeze(sessions.map((session) => Object.freeze(session)));
  }

  async revokeOwned(
    context: AuthenticatedRequestContext,
    targetSessionId: unknown,
  ): Promise<{ revokedCurrentSession: boolean }> {
    const parsedSessionId = z.uuid().parse(targetSessionId);
    const revoked = await this.dependencies.repository.revokeOwned({
      context,
      targetSessionId: parsedSessionId,
      revokedAt: this.dependencies.now(),
      reason: SESSION_REVOCATION_REASONS.LOGOUT,
    });

    if (!revoked) {
      throw new SessionNotFoundError();
    }

    return Object.freeze({
      revokedCurrentSession: parsedSessionId === context.sessionId,
    });
  }

  async revokeAllOwned(
    context: AuthenticatedRequestContext,
  ): Promise<{ revokedSessions: number }> {
    const revokedSessions = await this.dependencies.repository.revokeAllOwned(
      context,
      this.dependencies.now(),
    );

    return Object.freeze({ revokedSessions });
  }

  async rotate(
    current: AuthenticatedRequestContext,
    authentication: {
      passwordAuthenticatedAt: Date;
      mfaAuthenticatedAt: Date | null;
      mfaMethod: AuthenticationMfaMethod | null;
    },
    transaction?: Prisma.TransactionClient,
  ): Promise<IssuedSession> {
    const issuedAt = this.dependencies.now();
    const prepared = this.prepareSession(
      {
        userId: current.userId,
        schoolId: current.schoolId,
        role: current.role,
        ...authentication,
      },
      issuedAt,
    );

    await this.dependencies.repository.rotate(
      current,
      prepared.record,
      transaction,
    );

    return Object.freeze({
      absoluteExpiresAt: prepared.record.absoluteExpiresAt.toISOString(),
      context: prepared.context,
      idleExpiresAt: prepared.record.idleExpiresAt.toISOString(),
      token: prepared.token,
    });
  }

  private prepareSession(
    input: z.infer<typeof issuanceSchema>,
    issuedAt: Date,
  ): {
    context: AuthenticatedRequestContext;
    record: CreateSessionRecordInput;
    token: string;
  } {
    assertAuthenticationTimes(
      input.passwordAuthenticatedAt,
      input.mfaAuthenticatedAt,
      input.mfaMethod,
      issuedAt,
    );
    assertRoleMfaMethod(input.role, input.mfaMethod);

    const id = this.dependencies.generateId();
    const token = this.dependencies.generateToken();
    const idleExpiresAt = new Date(
      issuedAt.getTime() + SESSION_IDLE_LIFETIME_MILLISECONDS[input.role],
    );
    const absoluteExpiresAt = new Date(
      issuedAt.getTime() + SESSION_ABSOLUTE_LIFETIME_MILLISECONDS[input.role],
    );
    const record: CreateSessionRecordInput = {
      id,
      userId: input.userId,
      schoolId: input.schoolId,
      role: input.role,
      tokenDigest: digestOpaqueToken(token),
      createdAt: issuedAt,
      idleExpiresAt,
      absoluteExpiresAt,
      passwordAuthenticatedAt: input.passwordAuthenticatedAt,
      mfaAuthenticatedAt: input.mfaAuthenticatedAt,
      mfaMethod: input.mfaMethod,
    };
    const context = freezeContext({
      sessionId: id,
      userId: input.userId,
      schoolId: input.schoolId,
      role: input.role,
      passwordAuthenticatedAt: input.passwordAuthenticatedAt.toISOString(),
      mfaAuthenticatedAt: input.mfaAuthenticatedAt?.toISOString() ?? null,
      mfaMethod: input.mfaMethod,
    });

    return { context, record, token };
  }
}

export const sessionService = new SessionService();
