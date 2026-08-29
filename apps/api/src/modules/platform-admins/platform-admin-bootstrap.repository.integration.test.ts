import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import {
  AuthenticationChallengePurpose,
  AuthenticationFlowPurpose,
} from "../../generated/prisma/enums.js";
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
    const flowTokenDigest = randomBytes(32);
    const challengeSecretDigest = randomBytes(32);
    const challengeTargetDigest = randomBytes(32);
    const userId = randomUUID();
    const flowId = randomUUID();
    const challengeId = randomUUID();

    try {
      await managementDatabase.$transaction(async (transaction) => {
        const created = await persistFirstPlatformAdministrator(transaction, {
          userId,
          email: "platform-bootstrap@example.test",
          passwordHash: "module-one-platform-bootstrap-hash",
          flowId,
          flowTokenDigest,
          challengeId,
          challengeSecretDigest,
          challengeTargetDigest,
          createdAt,
          expiresAt,
        });
        const user = await transaction.user.findUniqueOrThrow({
          where: { id: created.userId },
        });
        const challenge = await transaction.authenticationChallenge.findFirstOrThrow(
          { where: { userId: created.userId } },
        );
        const flow = await transaction.authenticationFlow.findUniqueOrThrow({
          where: { id: flowId },
        });
        const event = await transaction.securityEvent.findFirstOrThrow({
          where: { subjectUserId: created.userId },
        });

        expect(user).toMatchObject({
          schoolId: null,
          role: UserRole.PLATFORM_ADMIN,
          email: "platform-bootstrap@example.test",
        });
        expect(challenge).toMatchObject({
          flowId,
          schoolId: null,
          purpose: AuthenticationChallengePurpose.PLATFORM_BOOTSTRAP,
          expiresAt,
        });
        expect(Buffer.from(challenge.secretDigest)).toEqual(
          challengeSecretDigest,
        );
        expect(Buffer.from(challenge.targetDigest)).toEqual(
          challengeTargetDigest,
        );
        expect(flow).toMatchObject({
          id: flowId,
          userId,
          purpose: AuthenticationFlowPurpose.PLATFORM_BOOTSTRAP,
          expiresAt,
        });
        expect(Buffer.from(flow.tokenHash)).toEqual(flowTokenDigest);
        expect(event).toMatchObject({
          schoolId: null,
          actorUserId: null,
          subjectUserId: created.userId,
          eventType: "platform_admin.bootstrap_created",
          outcome: "SUCCESS",
        });

        await expect(
          persistFirstPlatformAdministrator(transaction, {
            userId: randomUUID(),
            email: "second-platform-admin@example.test",
            passwordHash: "module-one-second-platform-hash",
            flowId: randomUUID(),
            flowTokenDigest: randomBytes(32),
            challengeId: randomUUID(),
            challengeSecretDigest: randomBytes(32),
            challengeTargetDigest: randomBytes(32),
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
