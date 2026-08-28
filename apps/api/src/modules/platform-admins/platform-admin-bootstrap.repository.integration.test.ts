import { randomBytes } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { AuthenticationChallengePurpose } from "../../generated/prisma/enums.js";
import { UserRole } from "../../generated/prisma/enums.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";
import {
  persistFirstPlatformAdministrator,
  PlatformAdministratorAlreadyExistsError,
} from "./platform-admin-bootstrap.repository.js";

const rollbackMarker = new Error("ROLL_BACK_PLATFORM_BOOTSTRAP_TEST");

afterAll(async () => {
  await disconnectDatabase();
});

describe("platform administrator bootstrap repository", () => {
  it("atomically creates the only platform admin, challenge, and audit event", async () => {
    let assertionsCompleted = false;
    const createdAt = new Date("2026-08-28T12:00:00.000Z");
    const expiresAt = new Date("2026-08-28T12:15:00.000Z");
    const bootstrapTokenDigest = randomBytes(32);

    try {
      await managementDatabase.$transaction(async (transaction) => {
        const created = await persistFirstPlatformAdministrator(transaction, {
          email: "platform-bootstrap@example.test",
          passwordHash: "module-one-platform-bootstrap-hash",
          bootstrapTokenDigest,
          createdAt,
          expiresAt,
        });
        const user = await transaction.user.findUniqueOrThrow({
          where: { id: created.userId },
        });
        const challenge = await transaction.authenticationChallenge.findFirstOrThrow(
          { where: { userId: created.userId } },
        );
        const event = await transaction.securityEvent.findFirstOrThrow({
          where: { subjectUserId: created.userId },
        });

        expect(user).toMatchObject({
          schoolId: null,
          role: UserRole.PLATFORM_ADMIN,
          email: "platform-bootstrap@example.test",
        });
        expect(challenge).toMatchObject({
          schoolId: null,
          purpose: AuthenticationChallengePurpose.PLATFORM_BOOTSTRAP,
          expiresAt,
        });
        expect(Buffer.from(challenge.secretDigest)).toEqual(
          bootstrapTokenDigest,
        );
        expect(event).toMatchObject({
          schoolId: null,
          actorUserId: null,
          subjectUserId: created.userId,
          eventType: "platform_admin.bootstrap_created",
          outcome: "SUCCESS",
        });

        await expect(
          persistFirstPlatformAdministrator(transaction, {
            email: "second-platform-admin@example.test",
            passwordHash: "module-one-second-platform-hash",
            bootstrapTokenDigest: randomBytes(32),
            createdAt,
            expiresAt,
          }),
        ).rejects.toBeInstanceOf(PlatformAdministratorAlreadyExistsError);

        assertionsCompleted = true;
        throw rollbackMarker;
      });
    } catch (error: unknown) {
      if (error !== rollbackMarker) {
        throw error;
      }
    }

    expect(assertionsCompleted).toBe(true);
  });
});
