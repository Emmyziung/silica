import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Prisma } from "../../../generated/prisma/client.js";
import {
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../../generated/prisma/enums.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { generateOpaqueToken } from "../../../shared/crypto/opaque-token.js";
import { authenticationFlowRepository } from "../flows/authentication-flow.repository.js";
import { AuthenticationFlowService } from "../flows/authentication-flow.service.js";
import { passwordAuthenticationService } from "../password/password-authentication.service.js";
import { hashPassword } from "../password/password.service.js";
import {
  PrismaSessionRepository,
  type SessionTransactionRunner,
} from "../sessions/session.repository.js";
import { SessionService } from "../sessions/session.service.js";
import {
  inRolledBackTransaction,
} from "../sessions/session.integration.helpers.js";
import {
  PrismaLoginRepository,
  type LoginTransactionRunner,
} from "./login.repository.js";
import { LoginService } from "./login.service.js";

const PASSWORD = "correct horse battery staple";
const NOW = new Date("2026-09-01T10:00:00.000Z");
let passwordHash: string;

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
});

afterAll(disconnectDatabase);

function loginServiceFor(
  transaction: Prisma.TransactionClient,
): LoginService {
  const loginRunner: LoginTransactionRunner = (_schoolId, operation) =>
    operation(transaction);
  const sessionRunner: SessionTransactionRunner = (
    _schoolId,
    operation,
    activeTransaction,
  ) => operation(activeTransaction ?? transaction);
  const sessions = new SessionService({
    generateId: randomUUID,
    generateToken: generateOpaqueToken,
    now: () => NOW,
    repository: new PrismaSessionRepository(sessionRunner),
  });

  return new LoginService({
    flowService: new AuthenticationFlowService({
      repository: authenticationFlowRepository,
      generateId: randomUUID,
      generateToken: generateOpaqueToken,
      now: () => NOW,
    }),
    now: () => NOW,
    passwordService: passwordAuthenticationService,
    repository: new PrismaLoginRepository(loginRunner),
    sessionService: sessions,
  });
}

describe("password login persistence", () => {
  it("uses email for teachers, tenant username for students, and creates full sessions", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const suffix = randomUUID().slice(0, 8);
      const school = await transaction.school.create({
        data: {
          name: "Login Identity School",
          slug: `login-identity-${suffix}`,
          status: SchoolStatus.ACTIVE,
          timezone: "Africa/Lagos",
        },
      });
      const teacherEmail = `teacher-${suffix}@example.test`;
      const studentEmail = `student-${suffix}@example.test`;
      const studentUsername = `student-${suffix}`;
      const teacher = await transaction.user.create({
        data: {
          schoolId: school.id,
          role: UserRole.TEACHER,
          status: UserStatus.ACTIVE,
          email: teacherEmail,
          normalizedEmail: teacherEmail,
          passwordHash,
          passwordChangedAt: NOW,
          emailVerifiedAt: NOW,
        },
      });
      const student = await transaction.user.create({
        data: {
          schoolId: school.id,
          role: UserRole.STUDENT,
          status: UserStatus.ACTIVE,
          email: studentEmail,
          normalizedEmail: studentEmail,
          username: studentUsername,
          normalizedUsername: studentUsername,
          passwordHash,
          passwordChangedAt: NOW,
          emailVerifiedAt: NOW,
        },
      });
      const service = loginServiceFor(transaction);
      const teacherLogin = await service.login(
        { identifier: teacherEmail, password: PASSWORD },
        school.id,
      );

      expect(teacherLogin).toMatchObject({ status: "AUTHENTICATED" });
      await expect(
        service.login(
          { identifier: studentEmail, password: PASSWORD },
          school.id,
        ),
      ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
      const studentLogin = await service.login(
        { identifier: studentUsername, password: PASSWORD },
        school.id,
      );
      expect(studentLogin).toMatchObject({ status: "AUTHENTICATED" });

      const sessions = await transaction.session.findMany({
        where: { userId: { in: [teacher.id, student.id] } },
      });
      expect(sessions).toHaveLength(2);
      expect(sessions.every(({ tokenHash }) => tokenHash.byteLength === 32)).toBe(
        true,
      );
    });
  });

  it("gives a school administrator only a five-minute pre-auth flow", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const suffix = randomUUID().slice(0, 8);
      const school = await transaction.school.create({
        data: {
          name: "Administrator Login School",
          slug: `administrator-login-${suffix}`,
          status: SchoolStatus.ACTIVE,
          timezone: "Africa/Lagos",
        },
      });
      const email = `administrator-${suffix}@example.test`;
      const administrator = await transaction.user.create({
        data: {
          schoolId: school.id,
          role: UserRole.SCHOOL_ADMIN,
          status: UserStatus.PENDING_VERIFICATION,
          email,
          normalizedEmail: email,
          passwordHash,
          passwordChangedAt: NOW,
          emailVerifiedAt: NOW,
        },
      });
      const service = loginServiceFor(transaction);
      const enrollment = await service.login(
        { identifier: email, password: PASSWORD },
        school.id,
      );

      expect(enrollment).toMatchObject({
        status: "PRE_AUTHENTICATION_REQUIRED",
        next: "MFA_ENROLLMENT",
      });
      if (enrollment.status !== "PRE_AUTHENTICATION_REQUIRED") {
        throw new Error("Expected a pre-authentication flow.");
      }
      expect(enrollment.flow.expiresAt).toEqual(
        new Date("2026-09-01T10:05:00.000Z"),
      );
      expect(await transaction.session.count({ where: { userId: administrator.id } })).toBe(
        0,
      );

      await transaction.passkeyCredential.create({
        data: {
          userId: administrator.id,
          schoolId: school.id,
          name: "Administrator test passkey",
          credentialId: randomBytes(32),
          publicKey: randomBytes(64),
        },
      });
      const mfaLogin = await service.login(
        { identifier: email, password: PASSWORD },
        school.id,
      );
      expect(mfaLogin).toMatchObject({
        status: "PRE_AUTHENTICATION_REQUIRED",
        next: "MFA",
        availableFactors: { passkey: true, totp: false },
      });
      expect(await transaction.session.count({ where: { userId: administrator.id } })).toBe(
        0,
      );
    });
  });
});
