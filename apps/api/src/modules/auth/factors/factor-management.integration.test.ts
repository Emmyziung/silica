import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import type { Prisma } from "../../../generated/prisma/client.js";
import {
  AuthenticationFlowPurpose,
  AuthenticationMfaMethod,
  UserRole,
} from "../../../generated/prisma/enums.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { authenticationFlowService } from "../flows/authentication-flow.service.js";
import { MfaFlowRepository } from "../mfa/mfa-flow.repository.js";
import { createActiveSchoolAdministrator } from "../mfa/mfa.integration.helpers.js";
import { inRolledBackTransaction } from "../sessions/session.integration.helpers.js";
import { sessionService } from "../sessions/session.service.js";
import { FactorManagementRepository } from "./factor-management.repository.js";
import { FactorManagementService } from "./factor-management.service.js";

afterAll(disconnectDatabase);

function storePasskey(transaction: Prisma.TransactionClient, userId: string, schoolId: string, name: string) {
  return transaction.passkeyCredential.create({
    data: { userId, schoolId, name, credentialId: randomBytes(32), publicKey: randomBytes(64) },
  });
}

describe("administrator factor changes", () => {
  it("protects factor ownership and minimums, and rotates and revokes sessions after removal", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const { school, user } = await createActiveSchoolAdministrator(transaction, "Factors");
      const first = await storePasskey(transaction, user.id, school.id, "First passkey");
      const second = await storePasskey(transaction, user.id, school.id, "Second passkey");
      const email = `other-${randomUUID()}@example.test`;
      const other = await transaction.user.create({
        data: {
          schoolId: school.id,
          role: UserRole.SCHOOL_ADMIN,
          status: "ACTIVE",
          email,
          normalizedEmail: email,
          passwordHash: user.passwordHash,
          emailVerifiedAt: new Date(),
          passwordChangedAt: new Date(),
        },
      });
      const foreign = await storePasskey(transaction, other.id, school.id, "Other admin passkey");
      const now = new Date();
      const authenticatedAt = new Date(now.getTime() - 9 * 60_000);
      const sessionInput = {
        userId: user.id,
        schoolId: school.id,
        role: UserRole.SCHOOL_ADMIN,
        passwordAuthenticatedAt: authenticatedAt,
        mfaAuthenticatedAt: authenticatedAt,
        mfaMethod: AuthenticationMfaMethod.PASSKEY,
      };
      const current = await sessionService.issue(sessionInput, transaction);
      const otherSession = await sessionService.issue(sessionInput, transaction);
      const repository = new FactorManagementRepository((_schoolId, operation) => operation(transaction));
      const factors = new FactorManagementService({
        repository,
        now: () => new Date(),
        flowService: authenticationFlowService,
      });

      const enrollment = await factors.beginEnrollment(current.context);
      await expect(transaction.authenticationFlow.findUniqueOrThrow({ where: { id: enrollment.id } }))
        .resolves.toMatchObject({
          purpose: AuthenticationFlowPurpose.MFA_ENROLLMENT,
          sessionId: current.context.sessionId,
          schoolId: school.id,
        });
      const enrollmentProof = {
        proof: { id: enrollment.id, token: enrollment.token },
        schoolId: school.id,
        sessionId: current.context.sessionId,
        allowedPurposes: new Set([AuthenticationFlowPurpose.MFA_ENROLLMENT]),
        at: now,
      };
      const flowRepository = new MfaFlowRepository((_schoolId, operation) => operation(transaction));
      await expect(flowRepository.inspect({ ...enrollmentProof, at: new Date() }))
        .resolves.toMatchObject({ id: enrollment.id });
      await expect(flowRepository.inspect({ ...enrollmentProof, sessionId: otherSession.context.sessionId }))
        .rejects.toMatchObject({ code: "INVALID_MFA_PROOF" });
      await expect(flowRepository.inspect({ ...enrollmentProof, at: new Date(now.getTime() + 2 * 60_000) }))
        .rejects.toMatchObject({ code: "INVALID_MFA_PROOF" });
      await expect(transaction.authenticationFlow.findUniqueOrThrow({ where: { id: enrollment.id } }))
        .resolves.toMatchObject({ attemptCount: 0, consumedAt: null });
      await expect(factors.removePasskey(current.context, foreign.id))
        .rejects.toMatchObject({ code: "FACTOR_OPERATION_DENIED" });

      const rotated = await factors.removePasskey(current.context, second.id);
      expect(rotated.context.sessionId).not.toBe(current.context.sessionId);
      await expect(transaction.session.findUniqueOrThrow({ where: { id: current.context.sessionId } }))
        .resolves.toMatchObject({ revocationReason: "ROTATED" });
      await expect(transaction.session.findUniqueOrThrow({ where: { id: otherSession.context.sessionId } }))
        .resolves.toMatchObject({ revocationReason: "SECURITY_CREDENTIAL_CHANGED" });
      await expect(transaction.authenticationFlow.findUniqueOrThrow({ where: { id: enrollment.id } }))
        .resolves.toMatchObject({ consumedAt: expect.any(Date) });
      await expect(factors.removePasskey(rotated.context, first.id))
        .rejects.toMatchObject({ code: "FACTOR_OPERATION_DENIED" });
      await expect(factors.beginEnrollment(current.context))
        .rejects.toMatchObject({ code: "FACTOR_OPERATION_DENIED" });

      const summary = await factors.list(rotated.context);
      expect(summary.passkeys).toEqual([expect.objectContaining({ id: first.id, name: "First passkey" })]);
      expect(summary.passkeys[0]).not.toHaveProperty("publicKey");
      expect(summary.passkeys[0]).not.toHaveProperty("credentialId");
    });
  });
});
