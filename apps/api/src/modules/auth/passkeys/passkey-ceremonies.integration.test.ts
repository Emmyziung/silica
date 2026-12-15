import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { env } from "../../../config/env.js";
import { AuthenticationMfaMethod } from "../../../generated/prisma/enums.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { generateOpaqueToken } from "../../../shared/crypto/opaque-token.js";
import { persistFirstPlatformAdministrator } from "../../platform-admins/platform-admin-bootstrap.repository.js";
import { PlatformAdminBootstrapService } from "../../platform-admins/platform-admin-bootstrap.service.js";
import { authenticationFlowService } from "../flows/authentication-flow.service.js";
import { PrismaLoginRepository } from "../login/login.repository.js";
import { LoginService } from "../login/login.service.js";
import { MfaFlowRepository } from "../mfa/mfa-flow.repository.js";
import { passwordAuthenticationService } from "../password/password-authentication.service.js";
import { hashPassword } from "../password/password.service.js";
import { administratorRecoveryFor, issueRecoveryEmailProof } from "../recovery/recovery.integration.helpers.js";
import { inRolledBackTransaction } from "../sessions/session.integration.helpers.js";
import { sessionService } from "../sessions/session.service.js";
import { PrismaStepUpRepository } from "../step-up/step-up.repository.js";
import { StepUpService } from "../step-up/step-up.service.js";
import { PasskeyAuthenticationService } from "./passkey-authentication.service.js";
import { createTestAuthenticator } from "./passkey-authenticator.test-helper.js";
import { PasskeyRegistrationService } from "./passkey-registration.service.js";
import { defaultPasskeyDependencies, relyingPartyId } from "./passkey.service.shared.js";

afterAll(disconnectDatabase);

describe("platform passkey ceremonies", () => {
  it.each([
    { ageMinutes: 0, expectedStatus: "AUTHENTICATED" },
    { ageMinutes: 11, expectedStatus: "LOGIN_REQUIRED" },
  ] as const)("verifies enrollment, signed login, step-up, and recovery with $ageMinutes minute old bootstrap proof", async ({ ageMinutes, expectedStatus }) => {
    const password = "a local passkey integration test password";
    const passwordHash = await hashPassword(password);
    await inRolledBackTransaction(async (transaction) => {
      const now = () => new Date();
      const bootstrap = new PlatformAdminBootstrapService({
        repository: { createFirst: (data) => persistFirstPlatformAdministrator(transaction, data) },
        acceptPassword: async () => password,
        hashAcceptedPassword: async () => passwordHash,
        generateUserId: randomUUID,
        generateFlowId: randomUUID,
        generateChallengeId: randomUUID,
        generateFlowToken: generateOpaqueToken,
        generateChallengeToken: generateOpaqueToken,
        now: () => new Date(Date.now() - ageMinutes * 60_000),
      });
      const email = `passkey-${randomUUID()}@example.test`;
      const { bootstrapToken, userId } = await bootstrap.createFirst({ email, password });
      const setupFlow = { bootstrapToken };
      const first = createTestAuthenticator();
      const second = createTestAuthenticator();
      const origin = env.PLATFORM_APP_ORIGIN;
      const rpId = relyingPartyId(null);
      const dependencies = {
        ...defaultPasskeyDependencies,
        flowRepository: new MfaFlowRepository((_schoolId, operation) => operation(transaction)),
        now,
      };
      const registration = new PasskeyRegistrationService(dependencies);
      const authentication = new PasskeyAuthenticationService(dependencies);
      const login = new LoginService({
        flowService: authenticationFlowService,
        now,
        passwordService: passwordAuthenticationService,
        repository: new PrismaLoginRepository((_schoolId, operation) => operation(transaction)),
        sessionService,
      });
      const stepUp = new StepUpService({
        flowService: authenticationFlowService,
        now,
        passwordService: passwordAuthenticationService,
        repository: new PrismaStepUpRepository((_schoolId, operation) => operation(transaction)),
      });

      async function enroll(authenticator: typeof first, name: string) {
        const { challengeId, options } = await registration.options(
          { flow: setupFlow, name }, null, null, origin,
        );
        const response = authenticator.register(options.challenge, origin, rpId);
        return registration.verify({ flow: setupFlow, name, challengeId, response }, null, null, origin);
      }

      await expect(enroll(first, "First credential")).resolves.toEqual({
        status: "ADDITIONAL_PASSKEY_REQUIRED",
        remainingPasskeys: 1,
      });
      await expect(transaction.session.count({ where: { userId } })).resolves.toBe(0);
      await expect(login.login({ identifier: email, password }, null))
        .rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
      const completed = await enroll(second, "Second credential");
      expect(completed.status).toBe(expectedStatus);
      if (completed.status === "ADDITIONAL_PASSKEY_REQUIRED") {
        throw new Error("Expected two registered passkeys to complete enrollment.");
      }
      expect(completed.recoveryCodes).toHaveLength(10);
      await expect(transaction.session.count({ where: { userId } }))
        .resolves.toBe(expectedStatus === "AUTHENTICATED" ? 1 : 0);
      await expect(registration.options({ flow: setupFlow, name: "Third credential" }, null, null, origin))
        .rejects.toMatchObject({ code: "INVALID_MFA_PROOF" });

      const preAuth = await login.login({ identifier: email, password }, null);
      if (preAuth.status !== "PRE_AUTHENTICATION_REQUIRED") {
        throw new Error("Expected password verification to require a passkey.");
      }
      expect(preAuth.next).toBe("MFA");
      const flow = { id: preAuth.flow.id, token: preAuth.flow.token };
      const loginOptions = await authentication.options({ flow }, null, null, origin);
      const loginProof = { flow, challengeId: loginOptions.challengeId };
      await expect(authentication.verify({
        ...loginProof,
        response: first.authenticate(loginOptions.options.challenge, "https://other.example.test", rpId),
      }, null, null, origin)).rejects.toMatchObject({ code: "INVALID_MFA_PROOF" });
      await expect(authentication.verify({
        ...loginProof,
        response: first.authenticate(loginOptions.options.challenge, origin, "other.example.test"),
      }, null, null, origin)).rejects.toMatchObject({ code: "INVALID_MFA_PROOF" });
      const validLogin = {
        ...loginProof,
        response: first.authenticate(loginOptions.options.challenge, origin, rpId),
      };
      const loggedIn = await authentication.verify(validLogin, null, null, origin);
      if (loggedIn.status !== "AUTHENTICATED") {
        throw new Error("Expected the passkey assertion to create a session.");
      }
      expect(loggedIn.session.context.mfaMethod).toBe(AuthenticationMfaMethod.PASSKEY);
      await expect(authentication.verify(validLogin, null, null, origin))
        .rejects.toMatchObject({ code: "INVALID_MFA_PROOF" });

      const current = loggedIn.session.context;
      await expect(stepUp.start({ password: "a mismatched test password" }, current))
        .rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
      const request = await stepUp.start({ password }, current);
      const stepUpFlow = { id: request.flow.id, token: request.flow.token };
      const stepUpOptions = await authentication.options({ flow: stepUpFlow }, null, current, origin);
      const verified = await authentication.verify({
        flow: stepUpFlow,
        challengeId: stepUpOptions.challengeId,
        response: second.authenticate(stepUpOptions.options.challenge, origin, rpId),
      }, null, current, origin);
      if (verified.status !== "AUTHENTICATED") {
        throw new Error("Expected passkey step-up to rotate the session.");
      }
      expect(verified.session.context.sessionId).not.toBe(current.sessionId);
      expect(verified.session.context.mfaMethod).toBe(AuthenticationMfaMethod.PASSKEY);
      await expect(transaction.session.findUniqueOrThrow({ where: { id: current.sessionId } }))
        .resolves.toMatchObject({ revocationReason: "ROTATED" });
      const stored = await transaction.passkeyCredential.findUniqueOrThrow({
        where: { credentialId: Buffer.from(first.id, "base64url") },
      });
      expect(stored.counter).toBe(3n);

      const recovery = administratorRecoveryFor(transaction);
      const user = await transaction.user.findUniqueOrThrow({ where: { id: userId } });
      const emailProof = await issueRecoveryEmailProof(transaction, user);
      await expect(recovery.passkeyOptions({ ...emailProof, challengeSecret: generateOpaqueToken() }, null, origin))
        .rejects.toMatchObject({ code: "INVALID_PASSWORD_RESET" });
      const assertion = await recovery.passkeyOptions(emailProof, null, origin);
      await expect(transaction.authenticationChallenge.findUniqueOrThrow({ where: { id: emailProof.challengeId } }))
        .resolves.toMatchObject({ consumedAt: null });
      const reset = {
        ...emailProof,
        password: "a new password from the passkey recovery integration test",
        factor: {
          method: "PASSKEY",
          challengeId: assertion.challengeId,
          response: first.authenticate(assertion.options.challenge, origin, rpId),
        },
      };
      const sessionCount = await transaction.session.count({ where: { userId } });
      await recovery.complete(reset, null, origin);
      await expect(recovery.complete(reset, null, origin)).rejects.toMatchObject({ code: "INVALID_PASSWORD_RESET" });
      await expect(transaction.session.count({ where: { userId } })).resolves.toBe(sessionCount);
      await expect(transaction.session.count({ where: { userId, revokedAt: null } })).resolves.toBe(0);
    });
  });
});
