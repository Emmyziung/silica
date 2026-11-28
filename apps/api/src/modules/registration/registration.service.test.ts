import type { Prisma } from "../../generated/prisma/client.js";
import {
  AuthenticationChallengePurpose,
  AuthenticationFlowPurpose,
  EmailOutboxKind,
  SchoolStatus,
} from "../../generated/prisma/enums.js";
import { describe, expect, it, vi } from "vitest";

import { SchoolRegistrationService } from "./registration.service.js";

const SCHOOL_ID = "92f51014-f147-4f1b-aede-dcc27e97e80d";
const ADMINISTRATOR_ID = "5ad9a41a-a0c0-46ab-a07e-7cd91aa36548";
const FLOW_ID = "2a93f165-03c8-498b-a02d-1ac48233c528";
const CHALLENGE_ID = "eb570c83-0087-4afd-8da1-887202ba90a0";
const NOW = new Date("2026-08-29T12:00:00.000Z");
const FLOW_EXPIRY = new Date("2026-08-30T12:00:00.000Z");
const transaction = {} as Prisma.TransactionClient;

function createDependencies() {
  const enqueue = vi.fn().mockResolvedValue({ id: "outbox-id" });
  const issueFlow = vi.fn().mockResolvedValue({
    id: FLOW_ID,
    token: "flow-token",
    expiresAt: FLOW_EXPIRY,
  });
  const issueChallenge = vi.fn().mockResolvedValue({
    id: CHALLENGE_ID,
    secret: "challenge-secret",
    expiresAt: FLOW_EXPIRY,
  });
  const consumeChallenge = vi.fn().mockResolvedValue({});
  const consumeFlow = vi.fn().mockResolvedValue({});
  const repository = {
    resendVerification: vi.fn(),
    createPending: vi.fn(
      async (
        _input: unknown,
        callback: (active: Prisma.TransactionClient) => Promise<void>,
      ) => callback(transaction),
    ),
    verifyEmail: vi.fn(
      async (
        _input: unknown,
        callback: (
          context: {
            schoolId: string;
            administratorId: string;
            administratorEmail: string;
          },
          active: Prisma.TransactionClient,
        ) => Promise<void>,
      ) => {
        const context = {
          schoolId: SCHOOL_ID,
          administratorId: ADMINISTRATOR_ID,
          administratorEmail: "admin@example.com",
        };
        await callback(context, transaction);
        return context;
      },
    ),
  };

  return {
    dependencies: {
      acceptPassword: vi.fn().mockResolvedValue("a secure long password"),
      buildVerificationLink: vi
        .fn()
        .mockReturnValue("https://app.example.test/verify-email#secret"),
      challengeService: {
        issueToken: issueChallenge,
        consumeToken: consumeChallenge,
      },
      emailOutboxService: { enqueue },
      flowService: { issue: issueFlow, consume: consumeFlow },
      generateId: vi
        .fn()
        .mockReturnValueOnce(SCHOOL_ID)
        .mockReturnValueOnce(ADMINISTRATOR_ID),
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

describe("school registration service", () => {
  it("requires a verified CSRF proof before doing password work", async () => {
    const { dependencies } = createDependencies();
    const service = new SchoolRegistrationService(dependencies);

    await expect(service.register({}, { csrfVerified: false })).rejects.toThrow();
    expect(dependencies.acceptPassword).not.toHaveBeenCalled();
  });

  it("creates the school, bound verification, and encrypted-outbox command in one unit", async () => {
    const { dependencies, enqueue, issueChallenge, issueFlow, repository } =
      createDependencies();
    const service = new SchoolRegistrationService(dependencies);

    await expect(
      service.register(
        {
          school: {
            name: "  Greenfield   School ",
            slug: "greenfield-school",
            timezone: "Africa/Lagos",
          },
          administrator: {
            email: " ADMIN@Example.COM ",
            password: "a secure long password",
          },
        },
        { csrfVerified: true },
      ),
    ).resolves.toEqual({
      schoolId: SCHOOL_ID,
      status: SchoolStatus.PENDING_EMAIL_VERIFICATION,
    });

    expect(repository.createPending).toHaveBeenCalledWith(
      expect.objectContaining({
        schoolName: "Greenfield School",
        administratorEmail: "admin@example.com",
        passwordHash: "argon2id-hash",
      }),
      expect.any(Function),
    );
    expect(issueFlow).toHaveBeenCalledWith(
      expect.objectContaining({
        schoolId: SCHOOL_ID,
        userId: ADMINISTRATOR_ID,
        purpose: AuthenticationFlowPurpose.SCHOOL_REGISTRATION,
      }),
      transaction,
    );
    expect(issueChallenge).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: AuthenticationChallengePurpose.SCHOOL_EMAIL_VERIFICATION,
        target: "admin@example.com",
      }),
      transaction,
    );
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: EmailOutboxKind.SCHOOL_EMAIL_VERIFICATION,
        recipientEmail: "admin@example.com",
        templateModel: expect.objectContaining({
          verificationUrl:
            "https://app.example.test/verify-email#secret",
        }),
      }),
      transaction,
    );
  });

  it("consumes both bound credentials before advancing approval state", async () => {
    const { dependencies, consumeChallenge, consumeFlow } = createDependencies();
    const service = new SchoolRegistrationService(dependencies);

    await expect(
      service.verifyEmail({
        challengeId: CHALLENGE_ID,
        challengeSecret: "challenge-secret",
        flowId: FLOW_ID,
        flowToken: "flow-token",
      }),
    ).resolves.toEqual({
      schoolId: SCHOOL_ID,
      status: SchoolStatus.PENDING_PLATFORM_APPROVAL,
    });

    expect(consumeChallenge).toHaveBeenCalledWith(
      expect.objectContaining({
        schoolId: SCHOOL_ID,
        target: "admin@example.com",
        purpose: AuthenticationChallengePurpose.SCHOOL_EMAIL_VERIFICATION,
      }),
      transaction,
    );
    expect(consumeFlow).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: AuthenticationFlowPurpose.SCHOOL_REGISTRATION,
      }),
      transaction,
    );
  });
});
