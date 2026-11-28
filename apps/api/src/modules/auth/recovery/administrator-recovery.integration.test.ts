import { randomUUID } from "node:crypto";

import { TOTP, URI } from "otpauth";
import { afterAll, describe, expect, it } from "vitest";

import { env } from "../../../config/env.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { generateOpaqueToken } from "../../../shared/crypto/opaque-token.js";
import { createActiveSchoolAdministrator } from "../mfa/mfa.integration.helpers.js";
import { verifyPassword } from "../password/password.service.js";
import { replaceRecoveryCodes } from "../recovery-codes/recovery-code.repository.js";
import { inRolledBackTransaction } from "../sessions/session.integration.helpers.js";
import { sessionService } from "../sessions/session.service.js";
import { createTotpEnrollment } from "../totp/totp.crypto.js";
import { administratorRecoveryFor, issueRecoveryEmailProof } from "./recovery.integration.helpers.js";

afterAll(disconnectDatabase);

const password = "a replacement password for the recovery integration tests";
const invalidReset = { code: "INVALID_PASSWORD_RESET" };

describe("administrator account recovery", () => {
  it("requires the school scope, email proof and an unused TOTP step, then revokes the session", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const { school, user } = await createActiveSchoolAdministrator(transaction, "TOTP recovery");
      const origin = env.TENANT_APP_ORIGIN_TEMPLATE.replace("{slug}", school.slug);
      const subject = { userId: user.id, schoolId: school.id };
      const { encrypted, uri } = createTotpEnrollment({ ...subject, email: user.email, issuer: "Silica" });
      const authenticator = URI.parse(uri);
      if (!(authenticator instanceof TOTP)) throw new Error("Expected an enrolled TOTP authenticator.");

      const enrolledAt = new Date();
      await transaction.totpCredential.create({ data: {
        ...subject, encryptedSecret: Uint8Array.from(encrypted.ciphertext),
        encryptionNonce: Uint8Array.from(encrypted.nonce), encryptionTag: Uint8Array.from(encrypted.tag),
        keyVersion: encrypted.keyVersion, createdAt: enrolledAt, confirmedAt: enrolledAt,
      } });
      const session = await sessionService.issue({
        ...subject, role: user.role, passwordAuthenticatedAt: new Date(),
        mfaAuthenticatedAt: new Date(), mfaMethod: "TOTP",
      }, transaction);
      const emailProof = await issueRecoveryEmailProof(transaction, user);
      const recovery = administratorRecoveryFor(transaction);
      const complete = (code: string) => ({ ...emailProof, password, factor: { method: "TOTP", code } });

      await expect(recovery.complete(complete(authenticator.generate()), null, env.PLATFORM_APP_ORIGIN))
        .rejects.toMatchObject(invalidReset);
      await expect(recovery.complete(
        { ...complete(authenticator.generate()), challengeSecret: generateOpaqueToken() }, school.id, origin,
      )).rejects.toMatchObject(invalidReset);
      await expect(recovery.complete(complete(authenticator.generate({ timestamp: Date.now() - 300_000 })), school.id, origin))
        .rejects.toMatchObject(invalidReset);
      await expect(transaction.authenticationChallenge.findUniqueOrThrow({ where: { id: emailProof.challengeId } }))
        .resolves.toMatchObject({ consumedAt: null, attemptCount: 1 });
      await expect(transaction.authenticationFlow.findUniqueOrThrow({ where: { id: emailProof.flowId } }))
        .resolves.toMatchObject({ consumedAt: null, attemptCount: 1 });
      const code = authenticator.generate();
      await recovery.complete(complete(code), school.id, origin);
      await expect(recovery.complete(complete(code), school.id, origin)).rejects.toMatchObject(invalidReset);
      const newProof = await issueRecoveryEmailProof(transaction, user);
      await expect(recovery.complete({ ...complete(code), ...newProof }, school.id, origin))
        .rejects.toMatchObject(invalidReset);
      const updated = await transaction.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(await verifyPassword(updated.passwordHash ?? "", password)).toBe(true);
      await expect(transaction.session.findMany({ where: { userId: user.id } })).resolves.toEqual([
        expect.objectContaining({ id: session.context.sessionId, revocationReason: "PASSWORD_RESET" }),
      ]);
    });
  });

  it.each(["school", "platform"] as const)("accepts a single-use recovery code in the %s namespace", async (namespace) => {
    await inRolledBackTransaction(async (transaction) => {
      const { school, user: schoolAdmin } = await createActiveSchoolAdministrator(transaction, "Recovery scope");
      const email = `platform-${randomUUID()}@example.test`;
      const user = namespace === "school" ? schoolAdmin : await transaction.user.create({ data: {
        role: "PLATFORM_ADMIN", status: "ACTIVE", email, normalizedEmail: email, emailVerifiedAt: new Date(),
        passwordHash: "initial password hash fixture", passwordChangedAt: new Date(),
      } });
      const origin = user.schoolId === null ? env.PLATFORM_APP_ORIGIN : env.TENANT_APP_ORIGIN_TEMPLATE.replace("{slug}", school.slug);
      const [code] = await replaceRecoveryCodes(transaction, { userId: user.id, schoolId: user.schoolId }, new Date());
      if (!code) throw new Error("Expected a generated recovery code.");
      const emailProof = await issueRecoveryEmailProof(transaction, user);
      const recovery = administratorRecoveryFor(transaction);
      const reset = { ...emailProof, password, factor: { method: "RECOVERY_CODE", code } };

      await expect(recovery.complete(reset, namespace === "school" ? null : school.id, origin))
        .rejects.toMatchObject(invalidReset);
      if (namespace === "platform") {
        await expect(recovery.complete({ ...reset, factor: { method: "TOTP", code: "123456" } }, null, origin))
          .rejects.toMatchObject(invalidReset);
      }
      await recovery.complete(reset, user.schoolId, origin);
      const freshProof = await issueRecoveryEmailProof(transaction, user);
      await expect(recovery.complete({ ...reset, ...freshProof }, user.schoolId, origin)).rejects.toMatchObject(invalidReset);
      await expect(transaction.recoveryCode.count({ where: { userId: user.id, usedAt: { not: null } } })).resolves.toBe(1);
      await expect(transaction.securityEvent.findFirstOrThrow({ where: {
        subjectUserId: user.id, eventType: "authentication.password_reset",
      } })).resolves.toMatchObject({ schoolId: user.schoolId, metadata: { method: "RECOVERY_CODE", revokedSessions: 0 } });
    });
  });
});
