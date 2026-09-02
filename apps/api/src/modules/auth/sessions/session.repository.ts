import type { Prisma } from "../../../generated/prisma/client.js";
import { SESSION_REVOCATION_REASONS } from "./session.constants.js";
import { SessionIssuanceDeniedError } from "./session.errors.js";
import { resolveSessionRecord } from "./session.repository.resolve.js";
import { runSessionTransaction } from "./session.repository.scope.js";
import type {
  CreateSessionRecordInput,
  LockedSessionRow,
  RevokeOwnedSessionInput,
  ResolveSessionInput,
  SessionRepository,
} from "./session.repository.types.js";
import {
  createSessionRecord,
  revokeSessionRecord,
} from "./session.repository.write.js";
import type {
  AuthenticatedRequestContext,
  SessionSummary,
} from "./session.types.js";

export type {
  CreateSessionRecordInput,
  RevokeOwnedSessionInput,
  ResolveSessionInput,
  SessionRepository,
} from "./session.repository.types.js";

export type SessionTransactionRunner = <T>(
  schoolId: string | null,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
  transaction?: Prisma.TransactionClient,
) => Promise<T>;

export class PrismaSessionRepository implements SessionRepository {
  constructor(
    private readonly runTransaction: SessionTransactionRunner =
      runSessionTransaction,
  ) {}

  async create(
    input: CreateSessionRecordInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<void> {
    await this.runTransaction(
      input.schoolId,
      (activeTransaction) => createSessionRecord(activeTransaction, input),
      transaction,
    );
  }

  async resolve(
    input: ResolveSessionInput,
  ): Promise<AuthenticatedRequestContext | null> {
    return this.runTransaction(input.schoolId, (transaction) =>
      resolveSessionRecord(transaction, input),
    );
  }

  async listOwned(
    context: AuthenticatedRequestContext,
    listedAt: Date,
  ): Promise<SessionSummary[]> {
    return this.runTransaction(context.schoolId, async (transaction) => {
      const sessions = await transaction.session.findMany({
        where: {
          userId: context.userId,
          schoolId: context.schoolId,
          revokedAt: null,
          idleExpiresAt: { gt: listedAt },
          absoluteExpiresAt: { gt: listedAt },
        },
        orderBy: [{ lastActivityAt: "desc" }, { id: "asc" }],
        select: {
          id: true,
          createdAt: true,
          lastActivityAt: true,
          idleExpiresAt: true,
          absoluteExpiresAt: true,
        },
      });

      return sessions.map((session) => ({
        ...session,
        current: session.id === context.sessionId,
      }));
    });
  }

  async revokeOwned(input: RevokeOwnedSessionInput): Promise<boolean> {
    return this.runTransaction(input.context.schoolId, async (transaction) => {
      const rows = await transaction.$queryRaw<
        Pick<LockedSessionRow, "id" | "schoolId" | "userId" | "revokedAt">[]
      >`
        SELECT "id", "school_id" AS "schoolId",
               "user_id" AS "userId", "revoked_at" AS "revokedAt"
          FROM "sessions"
         WHERE "id" = ${input.targetSessionId}::uuid
           AND "user_id" = ${input.context.userId}::uuid
           AND "school_id" IS NOT DISTINCT FROM ${input.context.schoolId}::uuid
         FOR UPDATE
      `;
      const session = rows[0];

      return session && session.revokedAt === null
        ? revokeSessionRecord(
            transaction,
            session,
            input.revokedAt,
            input.reason,
          )
        : false;
    });
  }

  async revokeAllOwned(
    context: AuthenticatedRequestContext,
    revokedAt: Date,
  ): Promise<number> {
    return this.runTransaction(context.schoolId, async (transaction) => {
      const sessions = await transaction.session.findMany({
        where: {
          userId: context.userId,
          schoolId: context.schoolId,
          revokedAt: null,
        },
        select: { id: true, schoolId: true, userId: true },
      });
      let revokedCount = 0;

      for (const session of sessions) {
        if (
          await revokeSessionRecord(
            transaction,
            session,
            revokedAt,
            SESSION_REVOCATION_REASONS.LOGOUT_ALL,
          )
        ) {
          revokedCount += 1;
        }
      }

      return revokedCount;
    });
  }

  async rotate(
    current: AuthenticatedRequestContext,
    replacement: CreateSessionRecordInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<void> {
    await this.runTransaction(
      current.schoolId,
      async (activeTransaction) => {
        const session = await activeTransaction.session.findFirst({
          where: {
            id: current.sessionId,
            userId: current.userId,
            schoolId: current.schoolId,
            revokedAt: null,
          },
          select: { id: true, userId: true, schoolId: true },
        });
        const revoked = session
          ? await revokeSessionRecord(
              activeTransaction,
              session,
              replacement.createdAt,
              SESSION_REVOCATION_REASONS.ROTATED,
            )
          : false;

        if (!revoked) {
          throw new SessionIssuanceDeniedError();
        }

        await createSessionRecord(activeTransaction, replacement);
      },
      transaction,
    );
  }
}

export const sessionRepository = new PrismaSessionRepository();
