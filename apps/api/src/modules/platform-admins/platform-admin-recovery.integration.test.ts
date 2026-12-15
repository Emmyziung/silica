import { randomBytes } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { env } from "../../config/env.js";
import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";
import { authenticationFlowService } from "../auth/flows/authentication-flow.service.js";
import { PrismaLoginRepository } from "../auth/login/login.repository.js";
import { LoginService } from "../auth/login/login.service.js";
import { MfaFlowRepository } from "../auth/mfa/mfa-flow.repository.js";
import { createActiveSchoolAdministrator } from "../auth/mfa/mfa.integration.helpers.js";
import { PasskeyAuthenticationService } from "../auth/passkeys/passkey-authentication.service.js";
import { createTestAuthenticator } from "../auth/passkeys/passkey-authenticator.test-helper.js";
import { PasskeyRegistrationService } from "../auth/passkeys/passkey-registration.service.js";
import { defaultPasskeyDependencies, relyingPartyId } from "../auth/passkeys/passkey.service.shared.js";
import { passwordAuthenticationService } from "../auth/password/password-authentication.service.js";
import { hashPassword, verifyPassword } from "../auth/password/password.service.js";
import { issueRecoveryEmailProof } from "../auth/recovery/recovery.integration.helpers.js";
import { replaceRecoveryCodes } from "../auth/recovery-codes/recovery-code.repository.js";
import { inRolledBackTransaction } from "../auth/sessions/session.integration.helpers.js";
import { sessionService } from "../auth/sessions/session.service.js";
import { persistPlatformAdministratorRecovery, PlatformAdminRecoveryDeniedError } from "./platform-admin-recovery.repository.js";

afterAll(disconnectDatabase);

describe("operator platform administrator recovery", () => {
  it("revokes existing access and requires fresh sign-in after two new passkeys", async () => {
    const initialPassword = "the platform administrator's original test password";
    const replacementPassword = "the platform administrator's replacement test password";
    const [oldHash, newHash] = await Promise.all([hashPassword(initialPassword), hashPassword(replacementPassword)]);
    await inRolledBackTransaction(async (transaction) => {
      const { user: schoolAdmin } = await createActiveSchoolAdministrator(transaction, "Platform scope");
      const email = schoolAdmin.normalizedEmail;
      const operation = { email, passwordHash: newHash, operator: "ops-test", incidentReference: "INC-431" };
      await expect(persistPlatformAdministratorRecovery(transaction, operation)).rejects.toBeInstanceOf(PlatformAdminRecoveryDeniedError);
      const now = new Date();
      const user = await transaction.user.create({ data: {
        role: "PLATFORM_ADMIN", status: "ACTIVE", email, normalizedEmail: email,
        emailVerifiedAt: now, passwordHash: oldHash, passwordChangedAt: now,
      } });
      const subject = { userId: user.id, schoolId: null };
      await transaction.passkeyCredential.createMany({
        data: ["Lost primary key", "Lost backup key"].map((name) => ({
          ...subject, name, credentialId: randomBytes(32), publicKey: randomBytes(77),
          counter: 0n, transports: ["internal"], backedUp: false,
        })),
      });
      await replaceRecoveryCodes(transaction, subject, now);
      const session = await sessionService.issue({
        ...subject, role: user.role, passwordAuthenticatedAt: now, mfaAuthenticatedAt: now, mfaMethod: "PASSKEY",
      }, transaction);
      const pending = await issueRecoveryEmailProof(transaction, user);

      const { bootstrapToken } = await persistPlatformAdministratorRecovery(transaction, operation);
      await expect(transaction.passkeyCredential.count({ where: subject })).resolves.toBe(0);
      await expect(transaction.recoveryCode.count({ where: subject })).resolves.toBe(0);
      await expect(transaction.session.findUniqueOrThrow({ where: { id: session.context.sessionId } }))
        .resolves.toMatchObject({ revocationReason: "PASSWORD_RESET" });
      await expect(transaction.authenticationChallenge.findUniqueOrThrow({ where: { id: pending.challengeId } }))
        .resolves.toMatchObject({ consumedAt: expect.any(Date) });
      await expect(transaction.authenticationFlow.findUniqueOrThrow({ where: { id: pending.flowId } }))
        .resolves.toMatchObject({ consumedAt: expect.any(Date) });
      await expect(transaction.user.findUniqueOrThrow({ where: { id: schoolAdmin.id } }))
        .resolves.toMatchObject({ passwordHash: schoolAdmin.passwordHash });
      const updated = await transaction.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(await verifyPassword(updated.passwordHash ?? "", replacementPassword)).toBe(true);
      await expect(transaction.securityEvent.findFirstOrThrow({ where: {
        subjectUserId: user.id, eventType: "platform_admin.operator_recovery_started",
      } })).resolves.toMatchObject({ metadata: {
        operator: operation.operator, incidentReference: operation.incidentReference, revokedPasskeys: 2, revokedRecoveryCodes: 10,
      } });

      const origin = env.PLATFORM_APP_ORIGIN;
      const passkeyDependencies = {
        ...defaultPasskeyDependencies,
        flowRepository: new MfaFlowRepository((_schoolId, run) => run(transaction)),
      };
      const registration = new PasskeyRegistrationService(passkeyDependencies);
      const login = new LoginService({
        flowService: authenticationFlowService, now: () => new Date(),
        passwordService: passwordAuthenticationService, sessionService,
        repository: new PrismaLoginRepository((_schoolId, run) => run(transaction)),
      });
      const primary = createTestAuthenticator();
      const backup = createTestAuthenticator();
      async function enroll(name: string, authenticator: typeof primary) {
        const flow = { bootstrapToken };
        const { options, challengeId } = await registration.options({ flow, name }, null, null, origin);
        const response = authenticator.register(options.challenge, origin, relyingPartyId(null));
        return registration.verify({ flow, name, challengeId, response }, null, null, origin);
      }

      await expect(enroll("First replacement", primary)).resolves.toMatchObject({ status: "ADDITIONAL_PASSKEY_REQUIRED" });
      await expect(login.login({ identifier: email, password: replacementPassword }, null))
        .rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
      await expect(enroll("Second replacement", backup)).resolves.toMatchObject({
        status: "LOGIN_REQUIRED", recoveryCodes: expect.arrayContaining([expect.any(String)]),
      });
      await expect(registration.options({ flow: { bootstrapToken }, name: "Replay" }, null, null, origin))
        .rejects.toMatchObject({ code: "INVALID_MFA_PROOF" });
      await expect(transaction.session.count({ where: { userId: user.id, revokedAt: null } })).resolves.toBe(0);
      await expect(login.login({ identifier: email, password: initialPassword }, null))
        .rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
      const pendingLogin = await login.login({ identifier: email, password: replacementPassword }, null);
      if (pendingLogin.status !== "PRE_AUTHENTICATION_REQUIRED" || pendingLogin.next !== "MFA") {
        throw new Error("Expected a separate passkey challenge after password verification.");
      }
      const authentication = new PasskeyAuthenticationService(passkeyDependencies);
      const flow = { id: pendingLogin.flow.id, token: pendingLogin.flow.token };
      const { challengeId, options } = await authentication.options({ flow }, null, null, origin);
      await expect(authentication.verify({
        flow, challengeId, response: primary.authenticate(options.challenge, origin, relyingPartyId(null)),
      }, null, null, origin)).resolves.toMatchObject({ status: "AUTHENTICATED" });
    });
  });
});
