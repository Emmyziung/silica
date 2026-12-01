import { afterAll, describe, expect, it } from "vitest";

import type { Prisma } from "../../../generated/prisma/client.js";
import { AuthenticationChallengePurpose, AuthenticationFlowPurpose, EmailOutboxKind, UserRole } from "../../../generated/prisma/enums.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { emailOutboxCryptography } from "../../email/email-outbox.crypto.js";
import { emailOutboxService } from "../../email/email-outbox.service.js";
import { authenticationChallengeService } from "../challenges/authentication-challenge.service.js";
import { authenticationFlowService } from "../flows/authentication-flow.service.js";
import { createActiveSchoolAdministrator } from "../mfa/mfa.integration.helpers.js";
import { hashPassword, verifyPassword } from "../password/password.service.js";
import { createActiveTenantUser, inRolledBackTransaction } from "../sessions/session.integration.helpers.js";
import { sessionService } from "../sessions/session.service.js";
import { PasswordResetRepository } from "./password-reset.repository.js";
import { PasswordResetService } from "./password-reset.service.js";
import { RecoveryRequestRepository } from "./recovery-request.repository.js";
import { RecoveryRequestService } from "./recovery-request.service.js";

afterAll(disconnectDatabase);

const PASSWORD = "the new local integration password";

function services(transaction: Prisma.TransactionClient) {
  return {
    request: new RecoveryRequestService({
      repository: new RecoveryRequestRepository((_schoolId, operation) => operation(transaction)),
      flows: authenticationFlowService,
      challenges: authenticationChallengeService,
      outbox: emailOutboxService,
    }),
    reset: new PasswordResetService({
      repository: new PasswordResetRepository((_schoolId, operation) => operation(transaction)),
      challenges: authenticationChallengeService,
      acceptPassword: async (password) => String(password),
      hashPassword,
    }),
  };
}

async function readResetProof(transaction: Prisma.TransactionClient, userId: string) {
  const message = await transaction.emailOutboxMessage.findFirstOrThrow({
    where: { userId, kind: EmailOutboxKind.PASSWORD_RECOVERY },
  });
  const model = emailOutboxCryptography.reveal(message, {
    encryptedTemplateModel: Buffer.from(message.encryptedTemplateModel),
    encryptionKeyVersion: message.encryptionKeyVersion,
    encryptionNonce: Buffer.from(message.encryptionNonce),
    encryptionTag: Buffer.from(message.encryptionTag),
  });
  const fragment = new URLSearchParams(new URL(String(model.recoveryUrl)).hash.slice(1));
  return {
    flowId: fragment.get("flow"),
    flowToken: fragment.get("flow_token"),
    challengeId: fragment.get("challenge"),
    challengeSecret: fragment.get("challenge_secret"),
    password: PASSWORD,
  };
}

describe("tenant password reset", () => {
  it.each([UserRole.TEACHER, UserRole.STUDENT, UserRole.GUARDIAN])("resets a %s password once and revokes existing authentication", async (role) => {
    await inRolledBackTransaction(async (transaction) => {
      const { school, user } = await createActiveTenantUser(transaction, "ResetOwn", role);
      const other = await createActiveTenantUser(transaction, "ResetOther", role);
      const current = await sessionService.issue({
        userId: user.id, schoolId: school.id, role,
        passwordAuthenticatedAt: new Date(), mfaAuthenticatedAt: null, mfaMethod: null,
      }, transaction);
      const otherSession = await sessionService.issue({
        userId: other.user.id, schoolId: other.school.id, role,
        passwordAuthenticatedAt: new Date(), mfaAuthenticatedAt: null, mfaMethod: null,
      }, transaction);
      const pending = await authenticationFlowService.issue({
        userId: user.id, schoolId: school.id, purpose: AuthenticationFlowPurpose.LOGIN,
        passwordAuthenticatedAt: new Date(),
      }, transaction);
      const oldChallenge = await authenticationChallengeService.issueToken({
        flowId: pending.id, flowExpiresAt: pending.expiresAt,
        schoolId: school.id, userId: user.id,
        purpose: AuthenticationChallengePurpose.WEBAUTHN_AUTHENTICATION, target: user.email,
      }, transaction);

      const recovery = services(transaction);
      await recovery.request.request({ email: user.email }, { schoolId: school.id, schoolSlug: school.slug });
      const proof = await readResetProof(transaction, user.id);
      await expect(recovery.reset.complete(proof, other.school.id))
        .rejects.toMatchObject({ code: "INVALID_PASSWORD_RESET" });
      await expect(recovery.reset.complete(proof, school.id)).resolves.toBeUndefined();
      await expect(recovery.reset.complete(proof, school.id))
        .rejects.toMatchObject({ code: "INVALID_PASSWORD_RESET" });

      const updated = await transaction.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(updated.passwordHash).not.toBe(user.passwordHash);
      expect(await verifyPassword(updated.passwordHash ?? "", PASSWORD)).toBe(true);
      await expect(transaction.session.findUniqueOrThrow({ where: { id: current.context.sessionId } }))
        .resolves.toMatchObject({ revocationReason: "PASSWORD_RESET" });
      await expect(transaction.session.findUniqueOrThrow({ where: { id: otherSession.context.sessionId } }))
        .resolves.toMatchObject({ revokedAt: null });
      await expect(transaction.authenticationFlow.findUniqueOrThrow({ where: { id: pending.id } }))
        .resolves.toMatchObject({ consumedAt: expect.any(Date) });
      await expect(transaction.authenticationChallenge.findUniqueOrThrow({ where: { id: oldChallenge.id } }))
        .resolves.toMatchObject({ consumedAt: expect.any(Date) });
      await expect(transaction.securityEvent.count({ where: {
        subjectUserId: user.id, schoolId: school.id, eventType: "authentication.password_reset",
      } })).resolves.toBe(1);
    });
  });

  it("keeps the school administrator's email recovery proof separate from email-only reset", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const { school, user } = await createActiveSchoolAdministrator(transaction, "Reset Admin");
      const recovery = services(transaction);
      await recovery.request.request({ email: user.email }, { schoolId: school.id, schoolSlug: school.slug });
      const proof = await readResetProof(transaction, user.id);
      await expect(recovery.reset.complete(proof, school.id))
        .rejects.toMatchObject({ code: "INVALID_PASSWORD_RESET" });
      await expect(transaction.user.findUniqueOrThrow({ where: { id: user.id } }))
        .resolves.toMatchObject({ passwordHash: user.passwordHash });
    });
  });
});
