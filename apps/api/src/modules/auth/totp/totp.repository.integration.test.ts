import { randomBytes, randomUUID } from "node:crypto";

import { Secret, TOTP } from "otpauth";
import { afterAll, describe, expect, it } from "vitest";

import { AuthenticationFlowPurpose } from "../../../generated/prisma/enums.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { createActiveSchoolAdministrator } from "../mfa/mfa.integration.helpers.js";
import type { LockedMfaFlow } from "../mfa/mfa-flow.repository.js";
import { inRolledBackTransaction } from "../sessions/session.integration.helpers.js";
import {
  createTotpEnrollment,
  matchTotpTimeStep,
  TOTP_DIGITS,
  TOTP_PERIOD_SECONDS,
} from "./totp.crypto.js";
import {
  acceptTotpTimeStep,
  lockTotpCredential,
  storePendingTotpCredential,
} from "./totp.repository.js";

afterAll(disconnectDatabase);

const NOW = new Date("2026-09-03T08:00:00.000Z");

describe("TOTP persistence", () => {
  it("stores only encrypted enrollment material and rejects reuse after confirmation", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const { school, user } = await createActiveSchoolAdministrator(
        transaction,
        "TOTP enrollment",
      );
      const flowRecord = await transaction.authenticationFlow.create({
        data: {
          userId: user.id,
          schoolId: school.id,
          purpose: AuthenticationFlowPurpose.MFA_ENROLLMENT,
          passwordAuthenticatedAt: NOW,
          tokenHash: randomBytes(32),
          createdAt: NOW,
          expiresAt: new Date(NOW.getTime() + 5 * 60_000),
        },
      });
      const flow: LockedMfaFlow = {
        id: flowRecord.id,
        userId: user.id,
        schoolId: school.id,
        sessionId: null,
        purpose: AuthenticationFlowPurpose.MFA_ENROLLMENT,
        passwordAuthenticatedAt: NOW,
        requiresFreshLogin: false,
        expiresAt: flowRecord.expiresAt,
        userRole: user.role,
        userStatus: user.status,
        email: user.email,
        passkeyCount: 0,
        hasConfirmedTotp: false,
        unusedRecoveryCodeCount: 0,
      };
      const enrollment = createTotpEnrollment({
        userId: user.id,
        schoolId: school.id,
        email: user.email,
        issuer: "Silica School",
      });
      await storePendingTotpCredential(
        transaction,
        flow,
        enrollment.encrypted,
        NOW,
        flow.expiresAt,
      );
      const pending = await lockTotpCredential(transaction, flow);
      const plaintextSecret = Buffer.from(Secret.fromBase32(enrollment.secret).bytes);

      expect(pending).not.toBeNull();
      expect(Buffer.from(pending?.encryptedSecret ?? []).equals(plaintextSecret))
        .toBe(false);
      expect(pending).toMatchObject({
        confirmedAt: null,
        enrollmentFlowId: flow.id,
        enrollmentExpiresAt: flow.expiresAt,
      });

      const secret = Secret.fromBase32(enrollment.secret);
      const code = TOTP.generate({
        secret,
        algorithm: "SHA1",
        digits: TOTP_DIGITS,
        period: TOTP_PERIOD_SECONDS,
        timestamp: NOW.getTime(),
      });
      const step = matchTotpTimeStep(secret.bytes, code, NOW);
      expect(step).not.toBeNull();
      expect(
        await acceptTotpTimeStep(
          transaction,
          pending!,
          step!,
          NOW,
          true,
        ),
      ).toBe(true);

      const confirmed = await lockTotpCredential(transaction, flow);
      expect(confirmed).toMatchObject({
        confirmedAt: NOW,
        enrollmentFlowId: null,
        enrollmentExpiresAt: null,
        lastUsedTimeStep: step,
      });
      expect(
        await acceptTotpTimeStep(
          transaction,
          confirmed!,
          step!,
          new Date(NOW.getTime() + 1_000),
          false,
        ),
      ).toBe(false);
    });
  });

  it("allows only one of two concurrent claims for the same time step", async () => {
    const created = await managementDatabase.$transaction((transaction) =>
      createActiveSchoolAdministrator(transaction, "TOTP concurrency"),
    );
    const createdAt = new Date();

    try {
      await managementDatabase.totpCredential.create({
        data: {
          id: randomUUID(),
          userId: created.user.id,
          schoolId: created.school.id,
          encryptedSecret: randomBytes(20),
          encryptionNonce: randomBytes(12),
          encryptionTag: randomBytes(16),
          keyVersion: "v1",
          confirmedAt: createdAt,
          createdAt,
        },
      });
      const claim = () =>
        withTenantTransaction(created.school.id, async (transaction) => {
          const credential = await lockTotpCredential(transaction, {
            userId: created.user.id,
            schoolId: created.school.id,
          });

          return credential
            ? acceptTotpTimeStep(
                transaction,
                credential,
                123_456n,
                new Date(),
                false,
              )
            : false;
        });
      const outcomes = await Promise.all([claim(), claim()]);

      expect(outcomes.sort()).toEqual([false, true]);
    } finally {
      await managementDatabase.user.delete({ where: { id: created.user.id } });
      await managementDatabase.school.delete({ where: { id: created.school.id } });
    }
  });
});
