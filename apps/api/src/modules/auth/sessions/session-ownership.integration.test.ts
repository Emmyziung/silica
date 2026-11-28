import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { UserRole } from "../../../generated/prisma/enums.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { generateOpaqueToken } from "../../../shared/crypto/opaque-token.js";
import {
  PrismaSessionRepository,
  type SessionTransactionRunner,
} from "./session.repository.js";
import { SessionService } from "./session.service.js";
import {
  createActiveTenantUser,
  inRolledBackTransaction,
} from "./session.integration.helpers.js";

afterAll(disconnectDatabase);

describe("session limits and ownership", () => {
  it("keeps only five active sessions when six issuance requests race", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const { school, user } = await createActiveTenantUser(
        transaction,
        "Limit",
      );
      const now = new Date("2026-09-01T10:00:00.000Z");
      const runner: SessionTransactionRunner = (_schoolId, operation) =>
        operation(transaction);
      const service = new SessionService({
        generateId: randomUUID,
        generateToken: generateOpaqueToken,
        now: () => now,
        repository: new PrismaSessionRepository(runner),
      });
      const issued = await Promise.all(
        Array.from({ length: 6 }, () =>
          service.issue({
            userId: user.id,
            schoolId: school.id,
            role: UserRole.TEACHER,
            passwordAuthenticatedAt: now,
            mfaAuthenticatedAt: null,
            mfaMethod: null,
          }),
        ),
      );

      const records = await transaction.session.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: "asc" },
      });
      expect(records.filter(({ revokedAt }) => revokedAt === null)).toHaveLength(5);
      const revoked = records.find(({ revokedAt }) => revokedAt !== null);
      expect(revoked?.revocationReason).toBe("MAXIMUM_ACTIVE_SESSIONS");
      const revokedIssue = issued.find(
        ({ context }) => context.sessionId === revoked?.id,
      );
      const activeIssue = issued.find(
        ({ context }) => context.sessionId !== revoked?.id,
      );

      await expect(service.resolve(revokedIssue?.token, school.id)).resolves.toBeNull();
      await expect(service.resolve(activeIssue?.token, school.id)).resolves.toEqual(
        activeIssue?.context,
      );
    });
  });

  it("cannot revoke another user's session ID and supports logout-all", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const first = await createActiveTenantUser(transaction, "OwnerA");
      const secondEmail = `owner-b-${randomUUID()}@example.test`;
      const secondUser = await transaction.user.create({
        data: {
          schoolId: first.school.id,
          role: UserRole.TEACHER,
          status: "ACTIVE",
          email: secondEmail,
          normalizedEmail: secondEmail,
          passwordHash: "module-four-session-test-hash",
          emailVerifiedAt: new Date(),
        },
      });
      const now = new Date("2026-09-01T14:00:00.000Z");
      const runner: SessionTransactionRunner = (_schoolId, operation) =>
        operation(transaction);
      const service = new SessionService({
        generateId: randomUUID,
        generateToken: generateOpaqueToken,
        now: () => now,
        repository: new PrismaSessionRepository(runner),
      });
      const firstSession = await service.issue({
        userId: first.user.id,
        schoolId: first.school.id,
        role: UserRole.TEACHER,
        passwordAuthenticatedAt: now,
        mfaAuthenticatedAt: null,
        mfaMethod: null,
      });
      const secondSession = await service.issue({
        userId: secondUser.id,
        schoolId: first.school.id,
        role: UserRole.TEACHER,
        passwordAuthenticatedAt: now,
        mfaAuthenticatedAt: null,
        mfaMethod: null,
      });

      await expect(
        service.revokeOwned(
          firstSession.context,
          secondSession.context.sessionId,
        ),
      ).rejects.toMatchObject({ code: "SESSION_NOT_FOUND" });
      expect(
        (await transaction.session.findUniqueOrThrow({
          where: { id: secondSession.context.sessionId },
        })).revokedAt,
      ).toBeNull();

      await expect(service.revokeAllOwned(firstSession.context)).resolves.toEqual({
        revokedSessions: 1,
      });
      await expect(service.resolve(firstSession.token, first.school.id)).resolves.toBeNull();
      await expect(service.resolve(secondSession.token, first.school.id)).resolves.toEqual(
        secondSession.context,
      );
    });
  });
});
