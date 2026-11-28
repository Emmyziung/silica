import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { env } from "../../../config/env.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { generateOpaqueToken } from "../../../shared/crypto/opaque-token.js";
import { VersionedHmacKeyRing } from "../../../shared/crypto/versioned-hmac.js";
import { authenticationChallengeRepository } from "../challenges/authentication-challenge.repository.js";
import { AuthenticationChallengeService } from "../challenges/authentication-challenge.service.js";
import { generateEmailOwnershipCode } from "../challenges/authentication-challenge.crypto.js";
import { authenticationFlowRepository } from "../flows/authentication-flow.repository.js";
import { AuthenticationFlowService, authenticationFlowService } from "../flows/authentication-flow.service.js";
import { PasskeyRegistrationService } from "../passkeys/passkey-registration.service.js";
import { generateRecoveryCode } from "../recovery-codes/recovery-code.crypto.js";
import { replaceRecoveryCodes } from "../recovery-codes/recovery-code.repository.js";
import { RecoveryCodeService } from "../recovery-codes/recovery-code.service.js";
import { inRolledBackTransaction } from "../sessions/session.integration.helpers.js";
import { TotpService } from "../totp/totp.service.js";
import { createActiveSchoolAdministrator } from "./mfa.integration.helpers.js";
import { MfaFlowRepository } from "./mfa-flow.repository.js";

afterAll(disconnectDatabase);

describe("MFA attempt limits and enrollment cooldowns", () => {
  it("shares one five-failure budget across TOTP and recovery codes and audits exhaustion once", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const { school, user } = await createActiveSchoolAdministrator(transaction, "MFA failure budget");
      const subject = { userId: user.id, schoolId: school.id };
      const [validCode] = await replaceRecoveryCodes(transaction, subject, new Date());
      const login = await authenticationFlowService.issue({
        ...subject, purpose: "LOGIN", passwordAuthenticatedAt: new Date(),
      }, transaction);
      const proof = { id: login.id, token: login.token };
      const flowRepository = new MfaFlowRepository((_schoolId, operation) => operation(transaction));
      const now = () => new Date();
      const totp = new TotpService({ flowRepository, now });
      const recoveryCodes = new RecoveryCodeService({ flowRepository, now });

      for (let index = 0; index < 2; index++) {
        await expect(totp.verify({ flow: proof, code: "123456" }, school.id, null))
          .rejects.toMatchObject({ code: "INVALID_MFA_PROOF" });
      }
      for (let index = 0; index < 3; index++) {
        await expect(recoveryCodes.verify({ flow: proof, code: generateRecoveryCode() }, school.id, null))
          .rejects.toMatchObject({ code: "INVALID_MFA_PROOF" });
      }
      await expect(recoveryCodes.verify({ flow: proof, code: validCode }, school.id, null))
        .rejects.toMatchObject({ code: "INVALID_MFA_PROOF" });
      await expect(transaction.authenticationFlow.findUniqueOrThrow({ where: { id: login.id } }))
        .resolves.toMatchObject({ attemptCount: 5, maxAttempts: 5 });
      await expect(transaction.recoveryCode.count({ where: { userId: user.id, usedAt: { not: null } } })).resolves.toBe(0);
      await expect(transaction.securityEvent.count({ where: { subjectUserId: user.id, eventType: "authentication.mfa_rejected" } }))
        .resolves.toBe(5);
      await expect(transaction.securityEvent.findMany({ where: { subjectUserId: user.id, eventType: "authentication.rate_limited" } }))
        .resolves.toEqual([expect.objectContaining({ metadata: { policy: "auth.mfa.flow", purpose: "LOGIN" } })]);
    });
  });

  it("allows enrollment replacement at one minute and preserves pending challenges before then", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const { school, user } = await createActiveSchoolAdministrator(transaction, "Enrollment cooldown");
      const subject = { userId: user.id, schoolId: school.id };
      const start = Date.now();
      let observedAt = new Date(start);
      const now = () => observedAt;
      const flows = new AuthenticationFlowService({
        repository: authenticationFlowRepository, now, generateId: randomUUID, generateToken: generateOpaqueToken,
      });
      const issue = () => flows.issue({ ...subject, purpose: "MFA_ENROLLMENT", passwordAuthenticatedAt: now() }, transaction);
      const original = await issue();
      const request = { flow: { id: original.id, token: original.token } };
      const flowRepository = new MfaFlowRepository((_schoolId, operation) => operation(transaction));
      const totp = new TotpService({ flowRepository, now });
      const challengeService = new AuthenticationChallengeService({
        repository: authenticationChallengeRepository, keyRing: new VersionedHmacKeyRing(env.AUTH_CODE_HMAC_KEYS),
        now, generateId: randomUUID, generateToken: generateOpaqueToken, generateCode: generateEmailOwnershipCode,
      });
      const passkey = new PasskeyRegistrationService({ flowRepository, now, challengeService });
      const origin = env.TENANT_APP_ORIGIN_TEMPLATE.replace("{schoolSlug}", school.slug);
      const enrollment = await totp.beginEnrollment(request, school.id, null);
      const options = await passkey.options({ ...request, name: "New passkey" }, school.id, null, origin);

      observedAt = new Date(start + 59_000);
      await expect(issue()).rejects.toMatchObject({ code: "RATE_LIMITED", retryAfterSeconds: 1 });
      await expect(totp.beginEnrollment(request, school.id, null))
        .rejects.toMatchObject({ code: "RATE_LIMITED", retryAfterSeconds: 1 });
      await expect(passkey.options({ ...request, name: "Replacement" }, school.id, null, origin))
        .rejects.toMatchObject({ code: "RATE_LIMITED", retryAfterSeconds: 1 });
      await expect(transaction.authenticationChallenge.findUniqueOrThrow({ where: { id: options.challengeId } }))
        .resolves.toMatchObject({ consumedAt: null });
      await expect(transaction.authenticationFlow.findUniqueOrThrow({ where: { id: original.id } }))
        .resolves.toMatchObject({ consumedAt: null });

      observedAt = new Date(start + 60_000);
      await expect(totp.beginEnrollment(request, school.id, null)).resolves.not.toMatchObject({ secret: enrollment.secret });
      const nextOptions = await passkey.options({ ...request, name: "Replacement" }, school.id, null, origin);
      expect(nextOptions.challengeId).not.toBe(options.challengeId);
      const nextFlow = await issue();
      expect(nextFlow.id).not.toBe(original.id);
      await expect(transaction.authenticationChallenge.findUniqueOrThrow({ where: { id: nextOptions.challengeId } }))
        .resolves.toMatchObject({ consumedAt: expect.any(Date) });
      await expect(transaction.authenticationFlow.findUniqueOrThrow({ where: { id: original.id } }))
        .resolves.toMatchObject({ consumedAt: expect.any(Date) });
    });
  });
});
