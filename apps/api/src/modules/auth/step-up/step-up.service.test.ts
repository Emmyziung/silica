import type { Prisma } from "../../../generated/prisma/client.js";
import {
  AuthenticationFlowPurpose,
  AuthenticationMfaMethod,
  UserRole,
} from "../../../generated/prisma/enums.js";
import { describe, expect, it, vi } from "vitest";

import type { AuthenticationFlowService } from "../flows/authentication-flow.service.js";
import type { PasswordAuthenticationService } from "../password/password-authentication.service.js";
import type { AuthenticatedRequestContext } from "../sessions/session.types.js";
import type {
  LockedStepUpAccount,
  StepUpRepository,
} from "./step-up.repository.js";
import { StepUpService } from "./step-up.service.js";

const NOW = new Date("2026-09-03T08:00:00.000Z");
const context: AuthenticatedRequestContext = {
  sessionId: "70e32f15-044a-43d6-84cb-959417e5bf59",
  userId: "68bf9bf4-d63a-4f61-b83f-cfdb9527e325",
  schoolId: "c9cb225b-f2be-4f8e-ab5f-4c6396b1a55f",
  role: UserRole.SCHOOL_ADMIN,
  passwordAuthenticatedAt: new Date(NOW.getTime() - 60 * 60_000).toISOString(),
  mfaAuthenticatedAt: new Date(NOW.getTime() - 60 * 60_000).toISOString(),
  mfaMethod: AuthenticationMfaMethod.PASSKEY,
};
const account: LockedStepUpAccount = {
  userId: context.userId,
  schoolId: context.schoolId,
  role: context.role,
  passwordHash: "argon2id-hash",
  passkeyCount: 1,
  hasConfirmedTotp: true,
  unusedRecoveryCodeCount: 8,
};

function harness(passwordAccepted: boolean) {
  const transaction = {
    securityEvent: { create: vi.fn().mockResolvedValue({}) },
  } as unknown as Prisma.TransactionClient;
  const issue = vi.fn().mockResolvedValue({
    id: "294867b6-92ca-470b-96b6-41f01c63d11e",
    token: Buffer.alloc(32, 15).toString("base64url"),
    expiresAt: new Date(NOW.getTime() + 5 * 60_000),
  });
  const verify = vi.fn().mockResolvedValue(passwordAccepted);
  const complete = vi.fn().mockImplementation(
    async (_context, _at, operation) => operation(account, transaction),
  );
  const service = new StepUpService({
    flowService: { issue } as unknown as Pick<
      AuthenticationFlowService,
      "issue"
    >,
    now: () => NOW,
    passwordService: { verify } as unknown as Pick<
      PasswordAuthenticationService,
      "verify"
    >,
    repository: { complete } as StepUpRepository,
  });

  return { complete, issue, service, transaction, verify };
}

describe("step-up service", () => {
  it("re-verifies the password and binds the MFA flow to the exact session", async () => {
    const { issue, service, transaction, verify } = harness(true);
    const result = await service.start(
      { password: "correct horse battery staple" },
      context,
    );

    expect(verify).toHaveBeenCalledWith(
      account,
      "correct horse battery staple",
      transaction,
    );
    expect(issue).toHaveBeenCalledWith(
      {
        userId: context.userId,
        schoolId: context.schoolId,
        sessionId: context.sessionId,
        purpose: AuthenticationFlowPurpose.STEP_UP,
        passwordAuthenticatedAt: NOW,
      },
      transaction,
    );
    expect(result.availableFactors).toEqual({
      passkey: true,
      totp: true,
      recoveryCode: true,
    });
  });

  it("returns the generic login error after a rejected password is audited", async () => {
    const { issue, service, transaction } = harness(false);

    await expect(
      service.start({ password: "incorrect password value" }, context),
    ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS", statusCode: 401 });
    expect(issue).not.toHaveBeenCalled();
    expect(transaction.securityEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        eventType: "authentication.step_up_password_rejected",
        outcome: "FAILURE",
        sessionId: context.sessionId,
      }),
    });
  });
});
