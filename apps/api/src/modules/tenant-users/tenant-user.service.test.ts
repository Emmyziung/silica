import type { Prisma } from "../../generated/prisma/client.js";
import {
  AuthenticationChallengePurpose,
  AuthenticationFlowPurpose,
  EmailOutboxKind,
  UserRole,
  UserStatus,
} from "../../generated/prisma/enums.js";
import { describe, expect, it, vi } from "vitest";

import { TenantUserService } from "./tenant-user.service.js";

const SCHOOL_ID = "853ca77a-89bd-4f50-afbf-2ed3ba0b6c08";
const ACTOR_ID = "fbf9114a-211c-4621-b6e2-273247482af5";
const SESSION_ID = "cd3a9ac3-ff44-47c8-a980-3df52e75b0c8";
const USER_ID = "5f977ca5-e7df-4e8b-ad09-e4a8f214c953";
const FLOW_ID = "88a7060a-aa91-410f-8591-30d3f24dc202";
const CHALLENGE_ID = "a3b7902e-5ee5-4729-bdf5-57ef81357078";
const NOW = new Date("2026-08-29T19:00:00.000Z");
const EXPIRY = new Date("2026-08-30T19:00:00.000Z");
const transaction = {} as Prisma.TransactionClient;

function createDependencies() {
  const enqueue = vi.fn().mockResolvedValue({ id: "outbox-id" });
  const issueFlow = vi.fn().mockResolvedValue({
    id: FLOW_ID,
    token: "flow-token",
    expiresAt: EXPIRY,
  });
  const issueChallenge = vi.fn().mockResolvedValue({
    id: CHALLENGE_ID,
    secret: "challenge-secret",
    expiresAt: EXPIRY,
  });
  const consumeChallenge = vi.fn().mockResolvedValue({});
  const consumeFlow = vi.fn().mockResolvedValue({});
  const repository = {
    resendActivation: vi.fn(),
    createInvited: vi.fn(
      async (
        _input: unknown,
        callback: (
          context: { schoolSlug: string },
          active: Prisma.TransactionClient,
        ) => Promise<void>,
      ) => callback({ schoolSlug: "greenfield-school" }, transaction),
    ),
    activate: vi.fn(
      async (
        _input: unknown,
        callback: (
          context: {
            schoolId: string;
            schoolSlug: string;
            userId: string;
            email: string;
            role: typeof UserRole.TEACHER;
          },
          active: Prisma.TransactionClient,
        ) => Promise<void>,
      ) => {
        const context = {
          schoolId: SCHOOL_ID,
          schoolSlug: "greenfield-school",
          userId: USER_ID,
          email: "teacher@example.com",
          role: UserRole.TEACHER,
        } as const;
        await callback(context, transaction);
        return { ...context, status: UserStatus.ACTIVE };
      },
    ),
  };

  return {
    dependencies: {
      acceptPassword: vi.fn().mockResolvedValue("a secure long password"),
      buildActivationLink: vi
        .fn()
        .mockReturnValue(
          "https://greenfield.example.test/activate-account#secret",
        ),
      challengeService: {
        issueToken: issueChallenge,
        consumeToken: consumeChallenge,
      },
      emailOutboxService: { enqueue },
      flowService: { issue: issueFlow, consume: consumeFlow },
      generateId: () => USER_ID,
      hashAcceptedPassword: vi.fn().mockResolvedValue("argon2id-hash"),
      now: () => NOW,
      repository,
    },
    consumeChallenge,
    consumeFlow,
    enqueue,
    issueChallenge,
    issueFlow,
    repository,
  };
}

const actorContext = {
  actorUserId: ACTOR_ID,
  sessionId: SESSION_ID,
  schoolId: SCHOOL_ID,
};

describe("tenant user service", () => {
  it("creates a student invitation without accepting a tenant ID or password in the payload", async () => {
    const { dependencies, enqueue, issueChallenge, issueFlow, repository } =
      createDependencies();
    const service = new TenantUserService(dependencies);

    await expect(
      service.invite(
        {
          email: " STUDENT@Example.COM ",
          role: UserRole.STUDENT,
          username: " Student.One ",
        },
        actorContext,
      ),
    ).resolves.toEqual({ userId: USER_ID, status: UserStatus.INVITED });

    expect(repository.createInvited).toHaveBeenCalledWith(
      expect.objectContaining({
        schoolId: SCHOOL_ID,
        email: "student@example.com",
        username: "student.one",
      }),
      expect.any(Function),
    );
    expect(issueFlow).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: AuthenticationFlowPurpose.ACCOUNT_ACTIVATION,
      }),
      transaction,
    );
    expect(issueChallenge).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: AuthenticationChallengePurpose.ACCOUNT_ACTIVATION,
        target: "student@example.com",
      }),
      transaction,
    );
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: EmailOutboxKind.ACCOUNT_ACTIVATION,
        recipientEmail: "student@example.com",
      }),
      transaction,
    );
  });

  it("rejects mass-assigned scope and invalid role/username combinations", async () => {
    const { dependencies, repository } = createDependencies();
    const service = new TenantUserService(dependencies);

    await expect(
      service.invite(
        {
          email: "teacher@example.com",
          role: UserRole.TEACHER,
          username: "not-allowed",
          schoolId: "attacker-controlled",
        },
        actorContext,
      ),
    ).rejects.toThrow();
    expect(repository.createInvited).not.toHaveBeenCalled();
  });

  it("requires CSRF proof, screens the chosen password, and atomically consumes activation", async () => {
    const { dependencies, consumeChallenge, consumeFlow, repository } =
      createDependencies();
    const service = new TenantUserService(dependencies);
    const activation = {
      challengeId: CHALLENGE_ID,
      challengeSecret: "challenge-secret",
      flowId: FLOW_ID,
      flowToken: "flow-token",
      password: "a secure long password",
    };

    await expect(
      service.activate(activation, { csrfVerified: false }, SCHOOL_ID),
    ).rejects.toThrow();
    expect(dependencies.acceptPassword).not.toHaveBeenCalled();

    await expect(
      service.activate(activation, { csrfVerified: true }, SCHOOL_ID),
    ).resolves.toEqual({
      schoolId: SCHOOL_ID,
      userId: USER_ID,
      status: UserStatus.ACTIVE,
    });
    expect(repository.activate).toHaveBeenCalledWith(
      expect.objectContaining({ schoolId: SCHOOL_ID, passwordHash: "argon2id-hash" }),
      expect.any(Function),
    );
    expect(consumeChallenge).toHaveBeenCalledWith(
      expect.objectContaining({
        schoolId: SCHOOL_ID,
        target: "teacher@example.com",
      }),
      transaction,
    );
    expect(consumeFlow).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: AuthenticationFlowPurpose.ACCOUNT_ACTIVATION,
      }),
      transaction,
    );
  });
});
