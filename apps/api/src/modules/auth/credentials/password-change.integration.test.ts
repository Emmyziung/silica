import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, describe, expect, it, vi } from "vitest";

import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { generateOpaqueToken } from "../../../shared/crypto/opaque-token.js";
import { authenticationFlowService } from "../flows/authentication-flow.service.js";
import { createActiveSchoolAdministrator } from "../mfa/mfa.integration.helpers.js";
import { hashPassword, verifyPassword } from "../password/password.service.js";
import { issueRecoveryEmailProof } from "../recovery/recovery.integration.helpers.js";
import { createActiveTenantUser, inRolledBackTransaction } from "../sessions/session.integration.helpers.js";
import { sessionRepository } from "../sessions/session.repository.js";
import { SessionService, sessionService } from "../sessions/session.service.js";
import { AccountSessionRepository } from "./account-session.repository.js";
import { PasswordChangeService } from "./password-change.service.js";

afterAll(disconnectDatabase);

const currentPassword = "current password for integration tests";
const newPassword = "new password for integration tests";

describe("signed-in password changes", () => {
  it("enforces stored administrator step-up and revokes every previous session and proof", async () => {
    const passwordHash = await hashPassword(currentPassword);
    await inRolledBackTransaction(async (transaction) => {
      const { school, user } = await createActiveSchoolAdministrator(transaction, "Password change");
      const { user: foreign } = await createActiveTenantUser(transaction, "ForeignPasswordChange");
      const subject = { userId: user.id, schoolId: school.id };
      await transaction.user.update({ where: { id: user.id }, data: { passwordHash } });
      await transaction.passkeyCredential.create({ data: {
        ...subject, name: "First passkey", credentialId: randomBytes(32), publicKey: randomBytes(64),
      } });
      const issue = (proofAt: Date, issuer = sessionService) => issuer.issue({
        ...subject, role: user.role, passwordAuthenticatedAt: proofAt, mfaAuthenticatedAt: proofAt, mfaMethod: "PASSKEY",
      }, transaction);
      const previousSignIn = new Date(Date.now() - 11 * 60_000);
      const stale = await issue(previousSignIn, new SessionService({
        generateId: randomUUID, generateToken: generateOpaqueToken,
        repository: sessionRepository, now: () => previousSignIn,
      }));
      const previous = await issue(new Date());
      const fresh = await issue(new Date());
      const login = await authenticationFlowService.issue({
        ...subject, purpose: "LOGIN", passwordAuthenticatedAt: new Date(),
      }, transaction);
      const recovery = await issueRecoveryEmailProof(transaction, user);
      const foreignRecovery = await issueRecoveryEmailProof(transaction, foreign);
      const acceptPassword = vi.fn(async (value: unknown) => String(value));
      const service = new PasswordChangeService({
        repository: new AccountSessionRepository((_schoolId, operation) => operation(transaction)),
        acceptPassword,
      });

      await expect(service.change({ currentPassword, newPassword }, {
        ...stale.context, passwordAuthenticatedAt: fresh.context.passwordAuthenticatedAt,
        mfaAuthenticatedAt: fresh.context.mfaAuthenticatedAt,
      })).rejects.toMatchObject({ code: "RECENT_AUTHENTICATION_REQUIRED" });
      await expect(service.change({ currentPassword: "incorrect password", newPassword }, fresh.context))
        .rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
      expect(acceptPassword).not.toHaveBeenCalled();
      await expect(transaction.securityEvent.count({ where: {
        subjectUserId: user.id, eventType: "authentication.password_change_rejected", outcome: "FAILURE",
      } })).resolves.toBe(1);

      const replacement = await service.change({ currentPassword, newPassword }, fresh.context);
      expect(replacement.context.mfaAuthenticatedAt).toBe(fresh.context.mfaAuthenticatedAt);
      expect(replacement.context.passwordAuthenticatedAt).toBe(fresh.context.passwordAuthenticatedAt);
      const updated = await transaction.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(await verifyPassword(updated.passwordHash ?? "", newPassword)).toBe(true);
      await expect(transaction.session.findMany({ where: { userId: user.id, revokedAt: null }, select: { id: true } }))
        .resolves.toEqual([{ id: replacement.context.sessionId }]);
      await expect(transaction.session.findUniqueOrThrow({ where: { id: previous.context.sessionId } }))
        .resolves.toMatchObject({ revocationReason: "SECURITY_CREDENTIAL_CHANGED" });
      await expect(transaction.authenticationFlow.findUniqueOrThrow({ where: { id: login.id } }))
        .resolves.toMatchObject({ consumedAt: expect.any(Date) });
      await expect(transaction.authenticationChallenge.findUniqueOrThrow({ where: { id: recovery.challengeId } }))
        .resolves.toMatchObject({ consumedAt: expect.any(Date) });
      await expect(transaction.authenticationChallenge.findUniqueOrThrow({ where: { id: foreignRecovery.challengeId } }))
        .resolves.toMatchObject({ consumedAt: null });
      await expect(transaction.securityEvent.count({ where: {
        subjectUserId: user.id, eventType: "authentication.password_changed", outcome: "SUCCESS",
      } })).resolves.toBe(1);
    });
  });

  it("binds the update to the password verified before screening", async () => {
    const [passwordHash, newerHash] = await Promise.all([
      hashPassword(currentPassword), hashPassword("a different password stored during screening"),
    ]);
    await inRolledBackTransaction(async (transaction) => {
      const { school, user } = await createActiveTenantUser(transaction, "PasswordChangedDuringScreening");
      await transaction.user.update({ where: { id: user.id }, data: { passwordHash } });
      const session = await sessionService.issue({
        userId: user.id, schoolId: school.id, role: user.role, passwordAuthenticatedAt: new Date(),
        mfaAuthenticatedAt: null, mfaMethod: null,
      }, transaction);
      const service = new PasswordChangeService({
        repository: new AccountSessionRepository((_schoolId, operation) => operation(transaction)),
        acceptPassword: async (value) => {
          await transaction.user.update({ where: { id: user.id }, data: { passwordHash: newerHash } });
          return String(value);
        },
      });

      await expect(service.change({ currentPassword, newPassword }, session.context))
        .rejects.toMatchObject({ code: "UNAUTHORIZED" });
      await expect(transaction.user.findUniqueOrThrow({ where: { id: user.id } }))
        .resolves.toMatchObject({ passwordHash: newerHash });
      await expect(transaction.session.findUniqueOrThrow({ where: { id: session.context.sessionId } }))
        .resolves.toMatchObject({ revokedAt: null });
    });
  });
});
