import { randomUUID } from "node:crypto";

import { TOTP, URI } from "otpauth";
import { afterAll, describe, expect, it } from "vitest";

import {
  AuthenticationMfaMethod,
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../../generated/prisma/enums.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { authenticationFlowService } from "../flows/authentication-flow.service.js";
import { PrismaLoginRepository } from "../login/login.repository.js";
import { LoginService } from "../login/login.service.js";
import { passwordAuthenticationService } from "../password/password-authentication.service.js";
import { hashPassword } from "../password/password.service.js";
import { inRolledBackTransaction } from "../sessions/session.integration.helpers.js";
import { sessionService } from "../sessions/session.service.js";
import { TotpService } from "../totp/totp.service.js";
import { MfaFlowRepository } from "./mfa-flow.repository.js";

afterAll(disconnectDatabase);

describe("initial school administrator enrollment", () => {
  it("requires approval and confirmed TOTP before issuing an administrator session", async () => {
    const password = "local integration test password";
    const passwordHash = await hashPassword(password);

    await inRolledBackTransaction(async (transaction) => {
      const suffix = randomUUID().slice(0, 8);
      const email = `initial-admin-${suffix}@example.test`;
      const school = await transaction.school.create({
        data: {
          name: "Administrator Enrollment School",
          slug: `admin-enrollment-${suffix}`,
          status: SchoolStatus.PENDING_PLATFORM_APPROVAL,
          timezone: "Africa/Lagos",
        },
      });
      const user = await transaction.user.create({
        data: {
          schoolId: school.id,
          role: UserRole.SCHOOL_ADMIN,
          status: UserStatus.PENDING_VERIFICATION,
          email,
          normalizedEmail: email,
          passwordHash,
          passwordChangedAt: new Date(),
          emailVerifiedAt: new Date(),
        },
      });
      await transaction.school.update({
        where: { id: school.id },
        data: { initialAdministratorId: user.id },
      });

      const login = new LoginService({
        flowService: authenticationFlowService,
        now: () => new Date(),
        passwordService: passwordAuthenticationService,
        repository: new PrismaLoginRepository((_schoolId, operation) =>
          operation(transaction),
        ),
        sessionService,
      });
      const totp = new TotpService({
        flowRepository: new MfaFlowRepository((_schoolId, operation) =>
          operation(transaction),
        ),
        now: () => new Date(),
      });
      const credentials = { identifier: email, password };

      await expect(login.login(credentials, school.id)).rejects.toMatchObject({
        code: "INVALID_CREDENTIALS",
      });
      await transaction.school.update({
        where: { id: school.id },
        data: { status: SchoolStatus.ACTIVE },
      });

      const preAuth = await login.login(credentials, school.id);
      if (preAuth.status !== "PRE_AUTHENTICATION_REQUIRED") {
        throw new Error("Expected an enrollment flow before session issuance.");
      }
      expect(preAuth.next).toBe("MFA_ENROLLMENT");
      const { id, token } = preAuth.flow;
      const flow = { id, token };
      await expect(transaction.session.count({ where: { userId: user.id } }))
        .resolves.toBe(0);

      const enrollment = await totp.beginEnrollment({ flow }, school.id, null);
      const authenticator = URI.parse(enrollment.otpauthUri);
      if (!(authenticator instanceof TOTP)) {
        throw new Error("Expected TOTP enrollment options.");
      }
      await expect(transaction.session.count({ where: { userId: user.id } }))
        .resolves.toBe(0);

      const proof = { flow, code: authenticator.generate() };
      const completion = await totp.confirmEnrollment(proof, school.id, null);
      expect(completion.status).toBe("AUTHENTICATED");
      if (completion.status !== "AUTHENTICATED") {
        throw new Error("Expected a session after confirming enrollment.");
      }
      expect(completion.recoveryCodes).toHaveLength(10);
      expect(completion.initialSchoolSetup).toBe(true);
      expect(completion.session.context).toMatchObject({
        userId: user.id,
        schoolId: school.id,
        mfaMethod: AuthenticationMfaMethod.TOTP,
      });
      await expect(transaction.user.findUniqueOrThrow({ where: { id: user.id } }))
        .resolves.toMatchObject({ status: UserStatus.ACTIVE });
      await expect(totp.confirmEnrollment(proof, school.id, null)).rejects.toMatchObject({
        code: "INVALID_MFA_PROOF",
      });
      await expect(transaction.session.count({ where: { userId: user.id } }))
        .resolves.toBe(1);
    });
  });
});
