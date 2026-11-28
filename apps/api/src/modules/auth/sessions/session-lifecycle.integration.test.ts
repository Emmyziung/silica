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

describe("session lifecycle persistence", () => {
  it("stores only a digest, renews activity, enforces tenant binding, and expires exactly", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const first = await createActiveTenantUser(transaction, "LifecycleA");
      const second = await createActiveTenantUser(transaction, "LifecycleB");
      let now = new Date("2026-09-01T10:00:00.000Z");
      const runner: SessionTransactionRunner = (_schoolId, operation) =>
        operation(transaction);
      const service = new SessionService({
        generateId: randomUUID,
        generateToken: generateOpaqueToken,
        now: () => now,
        repository: new PrismaSessionRepository(runner),
      });
      const issued = await service.issue({
        userId: first.user.id,
        schoolId: first.school.id,
        role: UserRole.TEACHER,
        passwordAuthenticatedAt: now,
        mfaAuthenticatedAt: null,
        mfaMethod: null,
      });
      const stored = await transaction.session.findUniqueOrThrow({
        where: { id: issued.context.sessionId },
      });

      expect(Buffer.from(stored.tokenHash).toString("utf8")).not.toContain(
        issued.token,
      );
      await expect(service.resolve(issued.token, second.school.id)).resolves.toBeNull();

      now = new Date("2026-09-01T10:20:00.000Z");
      await expect(service.resolve(issued.token, first.school.id)).resolves.toEqual(
        issued.context,
      );
      const renewed = await transaction.session.findUniqueOrThrow({
        where: { id: issued.context.sessionId },
      });
      expect(renewed.lastActivityAt).toEqual(now);
      expect(renewed.idleExpiresAt).toEqual(
        new Date("2026-09-01T11:20:00.000Z"),
      );

      now = renewed.idleExpiresAt;
      await expect(service.resolve(issued.token, first.school.id)).resolves.toBeNull();
      const expired = await transaction.session.findUniqueOrThrow({
        where: { id: issued.context.sessionId },
      });
      expect(expired.revocationReason).toBe("EXPIRED");
    });
  });

  it("rotates by revoking the old server-side session and creating a new token", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const { school, user } = await createActiveTenantUser(
        transaction,
        "Rotation",
      );
      let now = new Date("2026-09-01T12:00:00.000Z");
      const runner: SessionTransactionRunner = (_schoolId, operation) =>
        operation(transaction);
      const service = new SessionService({
        generateId: randomUUID,
        generateToken: generateOpaqueToken,
        now: () => now,
        repository: new PrismaSessionRepository(runner),
      });
      const original = await service.issue({
        userId: user.id,
        schoolId: school.id,
        role: UserRole.TEACHER,
        passwordAuthenticatedAt: now,
        mfaAuthenticatedAt: null,
        mfaMethod: null,
      });

      now = new Date("2026-09-01T12:01:00.000Z");
      const rotated = await service.rotate(original.context, {
        passwordAuthenticatedAt: now,
        mfaAuthenticatedAt: null,
        mfaMethod: null,
      });

      expect(rotated.token).not.toBe(original.token);
      expect(rotated.context.sessionId).not.toBe(original.context.sessionId);
      await expect(service.resolve(original.token, school.id)).resolves.toBeNull();
      await expect(service.resolve(rotated.token, school.id)).resolves.toEqual(
        rotated.context,
      );
      const oldSession = await transaction.session.findUniqueOrThrow({
        where: { id: original.context.sessionId },
      });
      expect(oldSession.revocationReason).toBe("ROTATED");
    });
  });
});
