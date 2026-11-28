import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import {
  AuthenticationChallengePurpose,
  AuthenticationFlowPurpose,
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../../generated/prisma/enums.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { generateOpaqueToken } from "../../../shared/crypto/opaque-token.js";
import { VersionedHmacKeyRing } from "../../../shared/crypto/versioned-hmac.js";
import { authenticationFlowRepository } from "../flows/authentication-flow.repository.js";
import {
  AuthenticationFlowService,
} from "../flows/authentication-flow.service.js";
import { createActiveTenantUser, inRolledBackTransaction } from "../sessions/session.integration.helpers.js";
import { sessionService } from "../sessions/session.service.js";
import {
  AuthenticationChallengeService,
  InvalidAuthenticationChallengeError,
} from "./authentication-challenge.service.js";
import { authenticationChallengeRepository } from "./authentication-challenge.repository.js";

const schoolIds: string[] = [];
const userIds: string[] = [];

async function createUser(label: string) {
  const suffix = randomUUID().slice(0, 8);
  const school = await managementDatabase.school.create({
    data: {
      name: `${label} Challenge School`,
      slug: `${label.toLowerCase()}-challenge-${suffix}`,
      status: SchoolStatus.ACTIVE,
      timezone: "Africa/Lagos",
    },
  });
  const email = `${label.toLowerCase()}-challenge-${suffix}@example.test`;
  const user = await managementDatabase.user.create({
    data: {
      schoolId: school.id,
      role: UserRole.SCHOOL_ADMIN,
      status: UserStatus.ACTIVE,
      email,
      normalizedEmail: email,
      passwordHash: "module-two-challenge-test-hash",
      emailVerifiedAt: new Date(),
    },
  });

  schoolIds.push(school.id);
  userIds.push(user.id);

  return { email, school, user };
}

afterAll(async () => {
  await managementDatabase.user.deleteMany({ where: { id: { in: userIds } } });
  await managementDatabase.school.deleteMany({
    where: { id: { in: schoolIds } },
  });
  await disconnectDatabase();
});

describe("authentication challenge persistence", () => {
  it("replaces an older challenge and binds proof to purpose and target", async () => {
    const { email, school, user } = await createUser("Binding");
    const flowService = new AuthenticationFlowService();
    const challengeService = new AuthenticationChallengeService();
    const flow = await flowService.issue({
      userId: user.id,
      schoolId: school.id,
      purpose: AuthenticationFlowPurpose.ACCOUNT_RECOVERY,
    });
    const challengeInput = {
      flowId: flow.id,
      flowExpiresAt: flow.expiresAt,
      userId: user.id,
      schoolId: school.id,
      purpose: AuthenticationChallengePurpose.PASSWORD_RECOVERY,
      target: email,
    };
    const first = await challengeService.issueToken(challengeInput);
    const second = await challengeService.issueToken(challengeInput);

    await expect(
      challengeService.consumeToken({
        id: second.id,
        flowId: flow.id,
        flowToken: flow.token,
        schoolId: randomUUID(),
        secret: second.secret,
        purpose: AuthenticationChallengePurpose.PASSWORD_RECOVERY,
        target: email,
      }),
    ).rejects.toBeInstanceOf(InvalidAuthenticationChallengeError);
    await expect(
      challengeService.consumeToken({
        id: second.id,
        flowId: flow.id,
        flowToken: flow.token,
        schoolId: school.id,
        secret: second.secret,
        purpose: AuthenticationChallengePurpose.ACCOUNT_ACTIVATION,
        target: email,
      }),
    ).rejects.toBeInstanceOf(InvalidAuthenticationChallengeError);
    await expect(
      challengeService.consumeToken({
        id: second.id,
        flowId: flow.id,
        flowToken: flow.token,
        schoolId: school.id,
        secret: second.secret,
        purpose: AuthenticationChallengePurpose.PASSWORD_RECOVERY,
        target: "different@example.test",
      }),
    ).rejects.toBeInstanceOf(InvalidAuthenticationChallengeError);

    await expect(
      challengeService.consumeToken({
        id: second.id,
        flowId: flow.id,
        flowToken: flow.token,
        schoolId: school.id,
        secret: second.secret,
        purpose: AuthenticationChallengePurpose.PASSWORD_RECOVERY,
        target: email,
      }),
    ).resolves.toMatchObject({ id: second.id, userId: user.id });

    const [firstRecord, secondRecord] = await Promise.all([
      managementDatabase.authenticationChallenge.findUniqueOrThrow({
        where: { id: first.id },
      }),
      managementDatabase.authenticationChallenge.findUniqueOrThrow({
        where: { id: second.id },
      }),
    ]);
    expect(firstRecord.consumedAt).not.toBeNull();
    expect(secondRecord.attemptCount).toBe(1);
    expect(secondRecord.consumedAt).not.toBeNull();
  });

  it("verifies a persisted email code after HMAC key rotation", async () => {
    const oldKey = Buffer.alloc(32, 10).toString("base64url");
    const newKey = Buffer.alloc(32, 11).toString("base64url");
    const flowService = new AuthenticationFlowService();
    const issuer = new AuthenticationChallengeService({
      repository: authenticationChallengeRepository,
      keyRing: new VersionedHmacKeyRing(`v1=${oldKey}`),
      generateId: randomUUID,
      generateToken: generateOpaqueToken,
      generateCode: () => "87654321",
      now: () => new Date(),
    });
    const verifier = new AuthenticationChallengeService({
      repository: authenticationChallengeRepository,
      keyRing: new VersionedHmacKeyRing(`v2=${newKey},v1=${oldKey}`),
      generateId: randomUUID,
      generateToken: generateOpaqueToken,
      generateCode: () => "00000000",
      now: () => new Date(),
    });
    await inRolledBackTransaction(async (transaction) => {
      const { school, user } = await createActiveTenantUser(transaction, "CodeRotation");
      const subject = { userId: user.id, schoolId: school.id };
      const passwordAuthenticatedAt = new Date();
      const session = await sessionService.issue({
        ...subject, role: user.role, passwordAuthenticatedAt, mfaAuthenticatedAt: null, mfaMethod: null,
      }, transaction);
      const binding = { ...subject, sessionId: session.context.sessionId };
      const flow = await flowService.issue({
        ...binding, purpose: AuthenticationFlowPurpose.EMAIL_CHANGE, passwordAuthenticatedAt,
      }, transaction);
      const challenge = await issuer.issueEmailOwnershipCode({
        ...binding, flowId: flow.id, flowExpiresAt: flow.expiresAt,
        purpose: AuthenticationChallengePurpose.EMAIL_CHANGE_NEW,
        target: "new-owner@example.test",
      }, transaction);
      const persisted = await transaction.authenticationChallenge.findUniqueOrThrow({
        where: { id: challenge.id },
      });

      expect(persisted.secretKeyVersion).toBe("v1");
      expect(Buffer.from(persisted.secretDigest).toString("utf8")).not.toContain(challenge.secret);
      await expect(verifier.consumeEmailOwnershipCode({
        ...binding, id: challenge.id, flowId: flow.id, flowToken: flow.token, secret: challenge.secret,
        purpose: AuthenticationChallengePurpose.EMAIL_CHANGE_NEW, target: "new-owner@example.test",
      }, transaction)).resolves.toMatchObject({ id: challenge.id, userId: user.id });
    });
  });

  it("rejects a challenge whose user, tenant, and flow scopes disagree", async () => {
    const first = await createUser("ScopeA");
    const second = await createUser("ScopeB");
    const flowService = new AuthenticationFlowService();
    const flow = await flowService.issue({
      userId: first.user.id,
      schoolId: first.school.id,
      purpose: AuthenticationFlowPurpose.ACCOUNT_RECOVERY,
    });

    await expect(
      managementDatabase.authenticationChallenge.create({
        data: {
          flowId: flow.id,
          userId: first.user.id,
          schoolId: second.school.id,
          purpose: AuthenticationChallengePurpose.PASSWORD_RECOVERY,
          secretDigest: randomBytes(32),
          targetDigest: randomBytes(32),
          expiresAt: flow.expiresAt,
        },
      }),
    ).rejects.toThrow(/challenge scope does not match its flow/i);
  });

  it("stops accepting a challenge after five incorrect secret attempts", async () => {
    const { email, school, user } = await createUser("Attempts");
    const flowService = new AuthenticationFlowService();
    const challengeService = new AuthenticationChallengeService();
    const flow = await flowService.issue({
      userId: user.id,
      schoolId: school.id,
      purpose: AuthenticationFlowPurpose.ACCOUNT_RECOVERY,
    });
    const challenge = await challengeService.issueToken({
      flowId: flow.id,
      flowExpiresAt: flow.expiresAt,
      userId: user.id,
      schoolId: school.id,
      purpose: AuthenticationChallengePurpose.PASSWORD_RECOVERY,
      target: email,
    });

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(
        challengeService.consumeToken({
          id: challenge.id,
          flowId: flow.id,
          flowToken: flow.token,
          schoolId: school.id,
          secret: generateOpaqueToken(),
          purpose: AuthenticationChallengePurpose.PASSWORD_RECOVERY,
          target: email,
        }),
      ).rejects.toBeInstanceOf(InvalidAuthenticationChallengeError);
    }

    await expect(
      challengeService.consumeToken({
        id: challenge.id,
        flowId: flow.id,
        flowToken: flow.token,
        schoolId: school.id,
        secret: challenge.secret,
        purpose: AuthenticationChallengePurpose.PASSWORD_RECOVERY,
        target: email,
      }),
    ).rejects.toBeInstanceOf(InvalidAuthenticationChallengeError);

    const record =
      await managementDatabase.authenticationChallenge.findUniqueOrThrow({
        where: { id: challenge.id },
      });
    expect(record.attemptCount).toBe(5);
    expect(record.consumedAt).toBeNull();
  });

  it("allows exactly one winner during concurrent challenge replay", async () => {
    const { email, school, user } = await createUser("Replay");
    const flowService = new AuthenticationFlowService();
    const challengeService = new AuthenticationChallengeService();
    const flow = await flowService.issue({
      userId: user.id,
      schoolId: school.id,
      purpose: AuthenticationFlowPurpose.ACCOUNT_RECOVERY,
    });
    const challenge = await challengeService.issueToken({
      flowId: flow.id,
      flowExpiresAt: flow.expiresAt,
      userId: user.id,
      schoolId: school.id,
      purpose: AuthenticationChallengePurpose.PASSWORD_RECOVERY,
      target: email,
    });
    const proof = {
      id: challenge.id,
      flowId: flow.id,
      flowToken: flow.token,
      schoolId: school.id,
      secret: challenge.secret,
      purpose: AuthenticationChallengePurpose.PASSWORD_RECOVERY,
      target: email,
    };

    const results = await Promise.allSettled([
      challengeService.consumeToken(proof),
      challengeService.consumeToken(proof),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(
      1,
    );
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(
      1,
    );
  });

  it("rejects an expired challenge while its parent flow remains valid", async () => {
    const { school, user } = await createUser("Expiry");
    let currentTime = new Date("2026-08-28T12:00:00.000Z");
    const flowService = new AuthenticationFlowService({
      repository: authenticationFlowRepository,
      generateId: randomUUID,
      generateToken: generateOpaqueToken,
      now: () => currentTime,
    });
    const challengeService = new AuthenticationChallengeService({
      repository: authenticationChallengeRepository,
      keyRing: new VersionedHmacKeyRing(
        `v1=${Buffer.alloc(32, 5).toString("base64url")}`,
      ),
      generateId: randomUUID,
      generateToken: generateOpaqueToken,
      generateCode: () => "00000000",
      now: () => currentTime,
    });
    const flow = await flowService.issue({
      userId: user.id,
      schoolId: school.id,
      purpose: AuthenticationFlowPurpose.ACCOUNT_RECOVERY,
    });
    const challenge = await challengeService.issueToken({
      flowId: flow.id,
      flowExpiresAt: flow.expiresAt,
      userId: user.id,
      schoolId: school.id,
      purpose: AuthenticationChallengePurpose.WEBAUTHN_AUTHENTICATION,
      target: "recovery-passkey",
    });
    currentTime = new Date(challenge.expiresAt);

    await expect(
      challengeService.consumeToken({
        id: challenge.id,
        flowId: flow.id,
        flowToken: flow.token,
        schoolId: school.id,
        secret: challenge.secret,
        purpose: AuthenticationChallengePurpose.WEBAUTHN_AUTHENTICATION,
        target: "recovery-passkey",
      }),
    ).rejects.toBeInstanceOf(InvalidAuthenticationChallengeError);

    const [flowRecord, challengeRecord] = await Promise.all([
      managementDatabase.authenticationFlow.findUniqueOrThrow({
        where: { id: flow.id },
      }),
      managementDatabase.authenticationChallenge.findUniqueOrThrow({
        where: { id: challenge.id },
      }),
    ]);
    expect(flowRecord.expiresAt > currentTime).toBe(true);
    expect(challengeRecord.attemptCount).toBe(0);
    expect(challengeRecord.consumedAt).toBeNull();
  });
});
