import type { Prisma } from "../../../generated/prisma/client.js";
import { UserRole, UserStatus } from "../../../generated/prisma/enums.js";
import { describe, expect, it, vi } from "vitest";

import type { LoginRepository } from "./login.repository.js";
import { LoginService } from "./login.service.js";
import type {
  LockedLoginAccount,
  LoginCredential,
} from "./login.types.js";

const SCHOOL_ID = "08aa471e-1323-4eff-b729-251ee0ef9870";
const USER_ID = "d3a9d266-1db8-4dc0-8e7e-b6933cc9c77f";
const SESSION_ID = "2e62c838-0be3-4455-b98e-e34d12d93f64";
const NOW = new Date("2026-09-01T10:00:00.000Z");

function credential(role: UserRole): LoginCredential {
  return {
    userId: USER_ID,
    schoolId: role === UserRole.PLATFORM_ADMIN ? null : SCHOOL_ID,
    role,
    status: UserStatus.ACTIVE,
    passwordHash: "argon2id-hash",
    passwordChangedAt: NOW,
  };
}

function account(
  role: UserRole,
  factors: { passkeyCount?: number; hasConfirmedTotp?: boolean } = {},
): LockedLoginAccount {
  return {
    ...credential(role),
    passkeyCount: factors.passkeyCount ?? 0,
    hasConfirmedTotp: factors.hasConfirmedTotp ?? false,
    unusedRecoveryCodeCount: 0,
  };
}

function repositoryFor(
  found: LoginCredential | null,
  locked?: LockedLoginAccount,
): LoginRepository {
  return {
    findCredential: vi.fn().mockResolvedValue(found),
    recordRejected: vi.fn(),
    completeAfterPassword: vi.fn(async (_input, completion) =>
      locked
        ? completion(locked, {} as Prisma.TransactionClient)
        : null,
    ),
  };
}

function createService(
  repository: LoginRepository,
  passwordVerified: boolean,
) {
  return new LoginService({
    flowService: {
      issue: vi.fn().mockResolvedValue({
        id: "4d019e53-57ea-4635-8f50-9ea24c3c4c47",
        token: "F".repeat(43),
        expiresAt: new Date("2026-09-01T10:05:00.000Z"),
      }),
    },
    now: () => NOW,
    passwordService: { verify: vi.fn().mockResolvedValue(passwordVerified) },
    repository,
    sessionService: {
      issue: vi.fn().mockResolvedValue({
        token: "S".repeat(43),
        idleExpiresAt: "2026-09-01T11:00:00.000Z",
        absoluteExpiresAt: "2026-09-01T22:00:00.000Z",
        context: {
          sessionId: SESSION_ID,
          userId: USER_ID,
          schoolId: SCHOOL_ID,
          role: UserRole.TEACHER,
          passwordAuthenticatedAt: NOW.toISOString(),
          mfaAuthenticatedAt: null,
        },
      }),
    },
  });
}

describe("password login service", () => {
  it("uses the same error and dummy-verification path for missing and wrong credentials", async () => {
    for (const found of [null, credential(UserRole.TEACHER)]) {
      const repository = repositoryFor(found);
      const service = createService(repository, false);

      await expect(
        service.login(
          { identifier: "teacher@example.test", password: "wrong-password" },
          SCHOOL_ID,
        ),
      ).rejects.toMatchObject({
        code: "INVALID_CREDENTIALS",
        statusCode: 401,
      });
      expect(repository.recordRejected).toHaveBeenCalledWith(
        SCHOOL_ID,
        found,
        NOW,
      );
    }
  });

  it("creates a full password-only session for a teacher", async () => {
    const teacher = account(UserRole.TEACHER);
    const service = createService(
      repositoryFor(teacher, teacher),
      true,
    );

    await expect(
      service.login(
        { identifier: "teacher@example.test", password: "valid-password" },
        SCHOOL_ID,
      ),
    ).resolves.toMatchObject({
      status: "AUTHENTICATED",
      session: { token: "S".repeat(43) },
    });
  });

  it("creates only an MFA-enrollment pre-auth flow for an administrator without factors", async () => {
    const administrator = account(UserRole.SCHOOL_ADMIN);
    const repository = repositoryFor(administrator, administrator);
    const flowService = { issue: vi.fn() };
    flowService.issue.mockResolvedValue({
      id: "4d019e53-57ea-4635-8f50-9ea24c3c4c47",
      token: "F".repeat(43),
      expiresAt: new Date("2026-09-01T10:05:00.000Z"),
    });
    const sessionService = { issue: vi.fn() };
    const service = new LoginService({
      flowService,
      now: () => NOW,
      passwordService: { verify: vi.fn().mockResolvedValue(true) },
      repository,
      sessionService,
    });

    await expect(
      service.login(
        { identifier: "admin@example.test", password: "valid-password" },
        SCHOOL_ID,
      ),
    ).resolves.toMatchObject({
      status: "PRE_AUTHENTICATION_REQUIRED",
      next: "MFA_ENROLLMENT",
      availableFactors: { passkey: false, totp: false },
    });
    expect(flowService.issue).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: "MFA_ENROLLMENT",
        passwordAuthenticatedAt: NOW,
      }),
      expect.anything(),
    );
    expect(sessionService.issue).not.toHaveBeenCalled();
  });

  it("requires an MFA pre-auth flow for an enrolled platform administrator", async () => {
    const platformAdministrator = account(UserRole.PLATFORM_ADMIN, {
      passkeyCount: 2,
    });
    const service = createService(
      repositoryFor(platformAdministrator, platformAdministrator),
      true,
    );

    await expect(
      service.login(
        { identifier: "platform@example.test", password: "valid-password" },
        null,
      ),
    ).resolves.toMatchObject({
      status: "PRE_AUTHENTICATION_REQUIRED",
      next: "MFA",
      availableFactors: { passkey: true, totp: false },
    });
  });

  it("does not let an incompletely bootstrapped platform administrator enroll from password login", async () => {
    const platformAdministrator = account(UserRole.PLATFORM_ADMIN, {
      passkeyCount: 1,
    });
    const service = createService(
      repositoryFor(platformAdministrator, platformAdministrator),
      true,
    );

    await expect(
      service.login(
        { identifier: "platform@example.test", password: "valid-password" },
        null,
      ),
    ).rejects.toMatchObject({
      code: "INVALID_CREDENTIALS",
      statusCode: 401,
    });
  });
});
