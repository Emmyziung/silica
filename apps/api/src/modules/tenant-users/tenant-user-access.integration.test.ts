import { randomBytes, randomUUID } from "node:crypto";

import { TOTP, URI } from "otpauth";
import { afterAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";

import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";
import { authenticationFlowService } from "../auth/flows/authentication-flow.service.js";
import { PrismaLoginRepository } from "../auth/login/login.repository.js";
import { LoginService } from "../auth/login/login.service.js";
import { MfaFlowRepository } from "../auth/mfa/mfa-flow.repository.js";
import { createActiveSchoolAdministrator } from "../auth/mfa/mfa.integration.helpers.js";
import { passwordAuthenticationService } from "../auth/password/password-authentication.service.js";
import { hashPassword } from "../auth/password/password.service.js";
import { issueRecoveryEmailProof } from "../auth/recovery/recovery.integration.helpers.js";
import { createActiveTenantUser, inRolledBackTransaction } from "../auth/sessions/session.integration.helpers.js";
import { sessionService } from "../auth/sessions/session.service.js";
import { TotpService } from "../auth/totp/totp.service.js";
import { TenantUserAccessRepository } from "./tenant-user-access.repository.js";
import { TenantUserAccessService } from "./tenant-user-access.service.js";

afterAll(disconnectDatabase);

describe("tenant access changes", () => {
  it("requires a same-school administrator, keeps the last administrator, and revokes access at each transition", async () => {
    const password = "a teacher password before administrator enrollment";
    const passwordHash = await hashPassword(password);
    await inRolledBackTransaction(async (transaction) => {
      const { school, user: initial } = await createActiveSchoolAdministrator(transaction, "Access management");
      const foreign = await createActiveTenantUser(transaction, "AccessForeign");
      await transaction.school.update({ where: { id: school.id }, data: { initialAdministratorId: initial.id } });
      const email = `promoted-${randomUUID()}@example.test`;
      const teacher = await transaction.user.create({ data: {
        schoolId: school.id, role: "TEACHER", status: "ACTIVE", email, normalizedEmail: email,
        passwordHash, emailVerifiedAt: new Date(), passwordChangedAt: new Date(),
      } });
      await transaction.passkeyCredential.create({ data: {
        schoolId: school.id, userId: initial.id, name: "Initial admin key",
        credentialId: randomBytes(32), publicKey: randomBytes(64),
      } });
      const current = await sessionService.issue({
        schoolId: school.id, userId: initial.id, role: "SCHOOL_ADMIN", passwordAuthenticatedAt: new Date(),
        mfaAuthenticatedAt: new Date(), mfaMethod: "PASSKEY",
      }, transaction);
      const formerTeacher = await sessionService.issue({
        schoolId: school.id, userId: teacher.id, role: "TEACHER", passwordAuthenticatedAt: new Date(),
        mfaAuthenticatedAt: null, mfaMethod: null,
      }, transaction);
      const oldRecovery = await issueRecoveryEmailProof(transaction, teacher);
      const access = new TenantUserAccessService(new TenantUserAccessRepository((_schoolId, operation) => operation(transaction)));

      await expect(access.suspend(initial.id, current.context)).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(access.changeRole(initial.id, { role: "TEACHER" }, current.context))
        .rejects.toMatchObject({ code: "CONFLICT" });
      await expect(access.suspend(foreign.user.id, current.context)).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(access.suspend(initial.id, formerTeacher.context)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(access.changeRole(teacher.id, { role: "PLATFORM_ADMIN" }, current.context)).rejects.toBeInstanceOf(ZodError);
      await expect(access.changeRole(teacher.id, { role: "TEACHER", schoolId: foreign.school.id }, current.context))
        .rejects.toBeInstanceOf(ZodError);
      await expect(access.changeRole(teacher.id, { role: "SCHOOL_ADMIN" }, current.context))
        .resolves.toMatchObject({ role: "SCHOOL_ADMIN", status: "PENDING_VERIFICATION" });
      await expect(access.suspend(initial.id, current.context)).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(transaction.session.findUniqueOrThrow({ where: { id: formerTeacher.context.sessionId } }))
        .resolves.toMatchObject({ revocationReason: "SECURITY_STATE_CHANGED" });
      await expect(transaction.authenticationChallenge.findUniqueOrThrow({ where: { id: oldRecovery.challengeId } }))
        .resolves.toMatchObject({ consumedAt: expect.any(Date) });

      const login = new LoginService({
        flowService: authenticationFlowService, now: () => new Date(), passwordService: passwordAuthenticationService,
        repository: new PrismaLoginRepository((_schoolId, operation) => operation(transaction)), sessionService,
      });
      const result = await login.login({ identifier: email, password }, school.id);
      if (result.status !== "PRE_AUTHENTICATION_REQUIRED" || result.next !== "MFA_ENROLLMENT") {
        throw new Error("Expected promotion to require MFA enrollment before sign-in.");
      }
      const totp = new TotpService({
        flowRepository: new MfaFlowRepository((_schoolId, operation) => operation(transaction)), now: () => new Date(),
      });
      const flow = { id: result.flow.id, token: result.flow.token };
      const enrollment = await totp.beginEnrollment({ flow }, school.id, null);
      const authenticator = URI.parse(enrollment.otpauthUri);
      if (!(authenticator instanceof TOTP)) throw new Error("Expected TOTP enrollment.");
      const second = await totp.confirmEnrollment({ flow, code: authenticator.generate() }, school.id, null);
      if (second.status !== "AUTHENTICATED") throw new Error("Expected administrator session after enrollment.");

      await expect(access.changeRole(initial.id, { role: "STUDENT", username: "former-admin" }, second.session.context))
        .resolves.toMatchObject({ role: "STUDENT", status: "ACTIVE" });
      await expect(transaction.passkeyCredential.count({ where: { userId: initial.id } })).resolves.toBe(0);
      await expect(transaction.session.findUniqueOrThrow({ where: { id: current.context.sessionId } }))
        .resolves.toMatchObject({ revocationReason: "SECURITY_STATE_CHANGED" });
      const demotedSession = await sessionService.issue({
        schoolId: school.id, userId: initial.id, role: "STUDENT", passwordAuthenticatedAt: new Date(),
        mfaAuthenticatedAt: null, mfaMethod: null,
      }, transaction);
      const newRecovery = await issueRecoveryEmailProof(transaction, initial);
      await expect(access.suspend(initial.id, second.session.context)).resolves.toMatchObject({ status: "SUSPENDED" });
      await expect(transaction.session.findUniqueOrThrow({ where: { id: demotedSession.context.sessionId } }))
        .resolves.toMatchObject({ revocationReason: "SECURITY_STATE_CHANGED" });
      await expect(transaction.authenticationFlow.findUniqueOrThrow({ where: { id: newRecovery.flowId } }))
        .resolves.toMatchObject({ consumedAt: expect.any(Date) });
      await expect(transaction.securityEvent.findFirstOrThrow({ where: { subjectUserId: initial.id, eventType: "user.suspended" } }))
        .resolves.toMatchObject({ metadata: { revokedSessions: 1 } });
    });
  });
});
