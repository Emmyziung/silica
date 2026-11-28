import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import {
  AuthenticationFlowPurpose,
  AuthenticationMfaMethod,
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../../generated/prisma/enums.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { generateOpaqueToken } from "../../../shared/crypto/opaque-token.js";
import { authenticationFlowRepository } from "./authentication-flow.repository.js";
import {
  AuthenticationFlowService,
  InvalidAuthenticationFlowError,
} from "./authentication-flow.service.js";

const schoolIds: string[] = [];
const userIds: string[] = [];

async function createUser(
  label: string,
  role: typeof UserRole.TEACHER | typeof UserRole.SCHOOL_ADMIN = UserRole.TEACHER,
) {
  const suffix = randomUUID().slice(0, 8);
  const school = await managementDatabase.school.create({
    data: {
      name: `${label} Flow School`,
      slug: `${label.toLowerCase()}-flow-${suffix}`,
      status: SchoolStatus.ACTIVE,
      timezone: "Africa/Lagos",
    },
  });
  const email = `${label.toLowerCase()}-flow-${suffix}@example.test`;
  const user = await managementDatabase.user.create({
    data: {
      schoolId: school.id,
      role,
      status: UserStatus.ACTIVE,
      email,
      normalizedEmail: email,
      passwordHash: "module-two-flow-test-hash",
      emailVerifiedAt: new Date(),
    },
  });

  schoolIds.push(school.id);
  userIds.push(user.id);

  return { school, user };
}

afterAll(async () => {
  await managementDatabase.user.deleteMany({ where: { id: { in: userIds } } });
  await managementDatabase.school.deleteMany({
    where: { id: { in: schoolIds } },
  });
  await disconnectDatabase();
});

describe("authentication flow persistence", () => {
  it("atomically replaces an older unconsumed flow of the same purpose", async () => {
    const { school, user } = await createUser("Replace");
    const service = new AuthenticationFlowService();
    const first = await service.issue({
      userId: user.id,
      schoolId: school.id,
      purpose: AuthenticationFlowPurpose.LOGIN,
      passwordAuthenticatedAt: new Date(),
    });
    const second = await service.issue({
      userId: user.id,
      schoolId: school.id,
      purpose: AuthenticationFlowPurpose.LOGIN,
      passwordAuthenticatedAt: new Date(),
    });
    const [firstRecord, secondRecord] = await Promise.all([
      managementDatabase.authenticationFlow.findUniqueOrThrow({
        where: { id: first.id },
      }),
      managementDatabase.authenticationFlow.findUniqueOrThrow({
        where: { id: second.id },
      }),
    ]);

    expect(firstRecord.consumedAt).not.toBeNull();
    expect(secondRecord.consumedAt).toBeNull();
    expect(Buffer.from(secondRecord.tokenHash).toString("utf8")).not.toContain(
      second.token,
    );
  });

  it("leaves only one active replacement during concurrent issuance", async () => {
    const { school, user } = await createUser("ConcurrentReplace");
    const service = new AuthenticationFlowService();
    const input = {
      userId: user.id,
      schoolId: school.id,
      purpose: AuthenticationFlowPurpose.LOGIN,
      passwordAuthenticatedAt: new Date(),
    };

    const issued = await Promise.all([
      service.issue(input),
      service.issue(input),
    ]);
    const records = await managementDatabase.authenticationFlow.findMany({
      where: { id: { in: issued.map((flow) => flow.id) } },
    });

    expect(records).toHaveLength(2);
    expect(records.filter((flow) => flow.consumedAt === null)).toHaveLength(1);
    expect(records.filter((flow) => flow.consumedAt !== null)).toHaveLength(1);
  });

  it("enforces five attempts and does not let purpose mismatch consume a flow", async () => {
    const { school, user } = await createUser("Attempts");
    const service = new AuthenticationFlowService();
    const issued = await service.issue({
      userId: user.id,
      schoolId: school.id,
      purpose: AuthenticationFlowPurpose.LOGIN,
      passwordAuthenticatedAt: new Date(),
    });

    await expect(
      service.consume({
        id: issued.id,
        token: issued.token,
        schoolId: school.id,
        purpose: AuthenticationFlowPurpose.STEP_UP,
      }),
    ).rejects.toBeInstanceOf(InvalidAuthenticationFlowError);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(
        service.consume({
          id: issued.id,
          token: generateOpaqueToken(),
          schoolId: school.id,
          purpose: AuthenticationFlowPurpose.LOGIN,
        }),
      ).rejects.toBeInstanceOf(InvalidAuthenticationFlowError);
    }

    await expect(
      service.consume({
        id: issued.id,
        token: issued.token,
        schoolId: school.id,
        purpose: AuthenticationFlowPurpose.LOGIN,
      }),
    ).rejects.toBeInstanceOf(InvalidAuthenticationFlowError);

    const record = await managementDatabase.authenticationFlow.findUniqueOrThrow({
      where: { id: issued.id },
    });
    expect(record.attemptCount).toBe(5);
    expect(record.consumedAt).toBeNull();
  });

  it("rejects a valid flow credential presented under another tenant", async () => {
    const first = await createUser("TenantA");
    const second = await createUser("TenantB");
    const service = new AuthenticationFlowService();
    const issued = await service.issue({
      userId: first.user.id,
      schoolId: first.school.id,
      purpose: AuthenticationFlowPurpose.LOGIN,
      passwordAuthenticatedAt: new Date(),
    });

    await expect(
      service.consume({
        id: issued.id,
        token: issued.token,
        schoolId: second.school.id,
        purpose: AuthenticationFlowPurpose.LOGIN,
      }),
    ).rejects.toBeInstanceOf(InvalidAuthenticationFlowError);

    const beforeCorrectTenant =
      await managementDatabase.authenticationFlow.findUniqueOrThrow({
        where: { id: issued.id },
      });
    expect(beforeCorrectTenant.attemptCount).toBe(0);
    expect(beforeCorrectTenant.consumedAt).toBeNull();

    await expect(
      service.consume({
        id: issued.id,
        token: issued.token,
        schoolId: first.school.id,
        purpose: AuthenticationFlowPurpose.LOGIN,
      }),
    ).resolves.toMatchObject({
      id: issued.id,
      schoolId: first.school.id,
      userId: first.user.id,
    });
  });

  it("allows exactly one winner when the same flow is consumed concurrently", async () => {
    const { school, user } = await createUser("Replay", UserRole.SCHOOL_ADMIN);
    await managementDatabase.passkeyCredential.create({
      data: {
        userId: user.id,
        schoolId: school.id,
        name: "Step-up test passkey",
        credentialId: randomBytes(32),
        publicKey: randomBytes(64),
      },
    });
    const now = new Date();
    const session = await managementDatabase.session.create({
      data: {
        userId: user.id,
        schoolId: school.id,
        tokenHash: randomBytes(32),
        roleSnapshot: UserRole.SCHOOL_ADMIN,
        createdAt: now,
        lastActivityAt: now,
        passwordAuthenticatedAt: now,
        mfaAuthenticatedAt: now,
        mfaMethod: AuthenticationMfaMethod.PASSKEY,
        idleExpiresAt: new Date(now.getTime() + 30 * 60_000),
        absoluteExpiresAt: new Date(now.getTime() + 8 * 60 * 60_000),
      },
    });
    const service = new AuthenticationFlowService();
    const issued = await service.issue({
      userId: user.id,
      schoolId: school.id,
      sessionId: session.id,
      purpose: AuthenticationFlowPurpose.STEP_UP,
      passwordAuthenticatedAt: new Date(),
    });
    const proof = {
      id: issued.id,
      token: issued.token,
      schoolId: school.id,
      sessionId: session.id,
      purpose: AuthenticationFlowPurpose.STEP_UP,
    };

    await expect(service.consume({ ...proof, sessionId: randomUUID() }))
      .rejects.toBeInstanceOf(InvalidAuthenticationFlowError);

    const results = await Promise.allSettled([
      service.consume(proof),
      service.consume(proof),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(
      1,
    );
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(
      1,
    );
  });

  it("rejects a flow at its exact expiry without spending an attempt", async () => {
    const { school, user } = await createUser("Expiry");
    let currentTime = new Date("2026-08-28T12:00:00.000Z");
    const service = new AuthenticationFlowService({
      repository: authenticationFlowRepository,
      generateId: randomUUID,
      generateToken: generateOpaqueToken,
      now: () => currentTime,
    });
    const issued = await service.issue({
      userId: user.id,
      schoolId: school.id,
      purpose: AuthenticationFlowPurpose.LOGIN,
      passwordAuthenticatedAt: currentTime,
    });
    currentTime = new Date(issued.expiresAt);

    await expect(
      service.consume({
        id: issued.id,
        token: issued.token,
        schoolId: school.id,
        purpose: AuthenticationFlowPurpose.LOGIN,
      }),
    ).rejects.toBeInstanceOf(InvalidAuthenticationFlowError);

    const record = await managementDatabase.authenticationFlow.findUniqueOrThrow({
      where: { id: issued.id },
    });
    expect(record.attemptCount).toBe(0);
    expect(record.consumedAt).toBeNull();
  });
});
