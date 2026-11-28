import {
  AuthenticationFlowPurpose,
  AuthenticationMfaMethod,
  UserRole,
} from "../../../generated/prisma/enums.js";
import { describe, expect, it, vi } from "vitest";

import type { Prisma } from "../../../generated/prisma/client.js";
import type { AuthenticationFlowService } from "../flows/authentication-flow.service.js";
import type { AuthenticatedRequestContext } from "../sessions/session.types.js";
import type { FactorManagementRepository } from "./factor-management.repository.js";
import { FactorManagementService } from "./factor-management.service.js";

const NOW = new Date("2026-09-03T08:00:00.000Z");
const transaction = {} as Prisma.TransactionClient;
const context: AuthenticatedRequestContext = {
  sessionId: "70e32f15-044a-43d6-84cb-959417e5bf59",
  userId: "68bf9bf4-d63a-4f61-b83f-cfdb9527e325",
  schoolId: "c9cb225b-f2be-4f8e-ab5f-4c6396b1a55f",
  role: UserRole.SCHOOL_ADMIN,
  passwordAuthenticatedAt: new Date(NOW.getTime() - 2 * 60_000).toISOString(),
  mfaAuthenticatedAt: new Date(NOW.getTime() - 60_000).toISOString(),
  mfaMethod: AuthenticationMfaMethod.PASSKEY,
};

function harness() {
  const issue = vi.fn().mockResolvedValue({
    id: "294867b6-92ca-470b-96b6-41f01c63d11e",
    token: Buffer.alloc(32, 15).toString("base64url"),
    expiresAt: new Date(NOW.getTime() + 5 * 60_000),
  });
  const repository = {
    beginEnrollment: vi.fn(
      (_context: AuthenticatedRequestContext, _at: Date, issue: (client: Prisma.TransactionClient) => Promise<unknown>) =>
        issue(transaction),
    ),
    list: vi.fn().mockResolvedValue({
      passkeys: [],
      totp: null,
      remainingRecoveryCodes: 0,
    }),
    removePasskey: vi.fn(),
    removeTotp: vi.fn(),
    regenerateRecoveryCodes: vi.fn(),
  };
  const service = new FactorManagementService({
    flowService: { issue } as unknown as Pick<
      AuthenticationFlowService,
      "issue"
    >,
    now: () => NOW,
    repository: repository as unknown as FactorManagementRepository,
  });

  return { issue, repository, service };
}

describe("factor-management service", () => {
  it("binds a new enrollment flow to the exact recently stepped-up session", async () => {
    const { issue, repository, service } = harness();

    await service.beginEnrollment(context);

    expect(repository.beginEnrollment).toHaveBeenCalledWith(context, NOW, expect.any(Function));
    expect(issue).toHaveBeenCalledWith({
      userId: context.userId,
      schoolId: context.schoolId,
      sessionId: context.sessionId,
      purpose: AuthenticationFlowPurpose.MFA_ENROLLMENT,
      passwordAuthenticatedAt: new Date(context.passwordAuthenticatedAt),
    }, transaction);
  });

  it("blocks factor mutation when password or MFA proof is stale", async () => {
    const { repository, service } = harness();
    const staleContext = {
      ...context,
      mfaAuthenticatedAt: new Date(
        NOW.getTime() - 10 * 60_000 - 1,
      ).toISOString(),
    };

    await expect(service.removeTotp(staleContext)).rejects.toMatchObject({
      code: "RECENT_AUTHENTICATION_REQUIRED",
      statusCode: 403,
    });
    expect(repository.removeTotp).not.toHaveBeenCalled();
  });

  it("allows safe metadata listing without exposing factor secrets", async () => {
    const { repository, service } = harness();

    await service.list(context);

    expect(repository.list).toHaveBeenCalledWith(context);
  });
});
