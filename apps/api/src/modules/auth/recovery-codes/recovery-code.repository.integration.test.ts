import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { managementDatabase } from "../../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { createActiveSchoolAdministrator } from "../mfa/mfa.integration.helpers.js";
import { inRolledBackTransaction } from "../sessions/session.integration.helpers.js";
import {
  generateRecoveryCode,
  protectRecoveryCode,
} from "./recovery-code.crypto.js";
import {
  claimRecoveryCode,
  consumeRecoveryCode,
  replaceRecoveryCodes,
} from "./recovery-code.repository.js";

afterAll(disconnectDatabase);

describe("recovery-code persistence", () => {
  it("stores ten digests, displays plaintext once, and consumes each code once", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const { school, user } = await createActiveSchoolAdministrator(
        transaction,
        "Recovery code",
      );
      const generatedAt = new Date();
      const codes = await replaceRecoveryCodes(
        transaction,
        { userId: user.id, schoolId: school.id },
        generatedAt,
      );
      const stored = await transaction.recoveryCode.findMany({
        where: { userId: user.id, schoolId: school.id },
        select: {
          codeDigest: true,
          keyVersion: true,
          usedAt: true,
        },
      });

      expect(codes).toHaveLength(10);
      expect(stored).toHaveLength(10);
      expect(stored.every(({ codeDigest }) => codeDigest.byteLength === 32))
        .toBe(true);
      expect(JSON.stringify(stored)).not.toContain(codes[0]);

      expect(
        await consumeRecoveryCode(
          transaction,
          { userId: user.id, schoolId: school.id },
          codes[0]!,
          new Date(generatedAt.getTime() + 1),
        ),
      ).toBe(true);
      expect(
        await consumeRecoveryCode(
          transaction,
          { userId: user.id, schoolId: school.id },
          codes[0]!,
          new Date(generatedAt.getTime() + 2),
        ),
      ).toBe(false);
      expect(
        await transaction.recoveryCode.count({
          where: { userId: user.id, schoolId: school.id, usedAt: null },
        }),
      ).toBe(9);
    });
  });

  it("allows only one of two concurrent claims for the same code", async () => {
    const created = await managementDatabase.$transaction((transaction) =>
      createActiveSchoolAdministrator(transaction, "Recovery concurrency"),
    );
    const code = generateRecoveryCode();
    const protectedCode = protectRecoveryCode(
      created.user.id,
      created.school.id,
      code,
    );

    try {
      await managementDatabase.recoveryCode.create({
        data: {
          id: randomUUID(),
          userId: created.user.id,
          schoolId: created.school.id,
          codeDigest: Uint8Array.from(protectedCode.digest),
          keyVersion: protectedCode.keyVersion,
        },
      });
      const claim = () =>
        withTenantTransaction(created.school.id, (transaction) =>
          claimRecoveryCode(
            transaction,
            { userId: created.user.id, schoolId: created.school.id },
            code,
            new Date(),
          ),
        );
      const outcomes = await Promise.all([claim(), claim()]);

      expect(outcomes.sort()).toEqual([false, true]);
    } finally {
      await managementDatabase.user.delete({ where: { id: created.user.id } });
      await managementDatabase.school.delete({ where: { id: created.school.id } });
    }
  });
});
