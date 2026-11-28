import {
  AuthenticationMfaMethod,
  UserRole,
} from "../../../generated/prisma/enums.js";
import { describe, expect, it, vi } from "vitest";

import type { SessionRepository } from "./session.repository.js";
import { SessionService } from "./session.service.js";

const USER_ID = "d3a9d266-1db8-4dc0-8e7e-b6933cc9c77f";
const SCHOOL_ID = "08aa471e-1323-4eff-b729-251ee0ef9870";
const SESSION_ID = "2e62c838-0be3-4455-b98e-e34d12d93f64";
const NOW = new Date("2026-09-01T10:00:00.000Z");

function repository(): SessionRepository {
  return {
    create: vi.fn(),
    resolve: vi.fn(),
    listOwned: vi.fn().mockResolvedValue([]),
    revokeOwned: vi.fn().mockResolvedValue(true),
    revokeAllOwned: vi.fn().mockResolvedValue(1),
    rotate: vi.fn(),
  };
}

function serviceWith(sessionRepository: SessionRepository): SessionService {
  return new SessionService({
    generateId: () => SESSION_ID,
    generateToken: () => "A".repeat(43),
    now: () => NOW,
    repository: sessionRepository,
  });
}

describe("session service", () => {
  it("issues an opaque teacher session with the specified idle and absolute limits", async () => {
    const sessionRepository = repository();
    const service = serviceWith(sessionRepository);
    const issued = await service.issue({
      userId: USER_ID,
      schoolId: SCHOOL_ID,
      role: UserRole.TEACHER,
      passwordAuthenticatedAt: NOW,
      mfaAuthenticatedAt: null,
      mfaMethod: null,
    });

    expect(issued.token).toBe("A".repeat(43));
    expect(issued.idleExpiresAt).toBe("2026-09-01T11:00:00.000Z");
    expect(issued.absoluteExpiresAt).toBe("2026-09-01T22:00:00.000Z");
    expect(issued.context).toEqual({
      sessionId: SESSION_ID,
      userId: USER_ID,
      schoolId: SCHOOL_ID,
      role: UserRole.TEACHER,
      passwordAuthenticatedAt: NOW.toISOString(),
      mfaAuthenticatedAt: null,
      mfaMethod: null,
    });
    expect(Object.isFrozen(issued.context)).toBe(true);

    const persisted = vi.mocked(sessionRepository.create).mock.calls[0]?.[0];
    expect(persisted?.tokenDigest).toHaveLength(32);
    expect(persisted?.tokenDigest.toString("utf8")).not.toContain(issued.token);
  });

  it("uses the shorter administrator limits and preserves verified MFA time", async () => {
    const sessionRepository = repository();
    const service = serviceWith(sessionRepository);
    const issued = await service.issue({
      userId: USER_ID,
      schoolId: SCHOOL_ID,
      role: UserRole.SCHOOL_ADMIN,
      passwordAuthenticatedAt: new Date(NOW.getTime() - 60_000),
      mfaAuthenticatedAt: NOW,
      mfaMethod: AuthenticationMfaMethod.PASSKEY,
    });

    expect(issued.idleExpiresAt).toBe("2026-09-01T10:30:00.000Z");
    expect(issued.absoluteExpiresAt).toBe("2026-09-01T18:00:00.000Z");
    expect(issued.context.mfaAuthenticatedAt).toBe(NOW.toISOString());
  });

  it("rejects stale password proof and MFA ordered before password proof", async () => {
    const service = serviceWith(repository());

    await expect(
      service.issue({
        userId: USER_ID,
        schoolId: SCHOOL_ID,
        role: UserRole.TEACHER,
        passwordAuthenticatedAt: new Date(NOW.getTime() - 10 * 60_000 - 1),
        mfaAuthenticatedAt: null,
        mfaMethod: null,
      }),
    ).rejects.toThrow(/recent password/i);
    await expect(
      service.issue({
        userId: USER_ID,
        schoolId: SCHOOL_ID,
        role: UserRole.SCHOOL_ADMIN,
        passwordAuthenticatedAt: NOW,
        mfaAuthenticatedAt: new Date(NOW.getTime() - 1),
        mfaMethod: AuthenticationMfaMethod.PASSKEY,
      }),
    ).rejects.toThrow(/MFA authentication time/i);
  });

  it("returns null for malformed tokens without querying persistence", async () => {
    const sessionRepository = repository();
    const service = serviceWith(sessionRepository);

    await expect(service.resolve("not-a-session", SCHOOL_ID)).resolves.toBeNull();
    expect(sessionRepository.resolve).not.toHaveBeenCalled();
  });

  it("never permits a self-service session ID to revoke another identity implicitly", async () => {
    const sessionRepository = repository();
    vi.mocked(sessionRepository.revokeOwned).mockResolvedValue(false);
    const service = serviceWith(sessionRepository);
    const context = {
      sessionId: SESSION_ID,
      userId: USER_ID,
      schoolId: SCHOOL_ID,
      role: UserRole.TEACHER,
      passwordAuthenticatedAt: NOW.toISOString(),
      mfaAuthenticatedAt: null,
      mfaMethod: null,
    };

    await expect(
      service.revokeOwned(
        context,
        "4d019e53-57ea-4635-8f50-9ea24c3c4c47",
      ),
    ).rejects.toMatchObject({ code: "SESSION_NOT_FOUND", statusCode: 404 });
  });
});
