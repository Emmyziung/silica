import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";
import { AccountSessionRepository } from "../auth/credentials/account-session.repository.js";
import { issueRecoveryEmailProof } from "../auth/recovery/recovery.integration.helpers.js";
import { createActiveTenantUser, inRolledBackTransaction } from "../auth/sessions/session.integration.helpers.js";
import { sessionService } from "../auth/sessions/session.service.js";
import { SchoolSuspensionService } from "./school-suspension.service.js";

afterAll(disconnectDatabase);

describe("school suspension", () => {
  it("revokes every session and outstanding proof in the affected school only", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const tenant = await createActiveTenantUser(transaction, "SuspendSchool");
      const other = await createActiveTenantUser(transaction, "ContinueSchool");
      const email = `suspend-platform-${randomUUID()}@example.test`;
      const platform = await transaction.user.create({ data: {
        role: "PLATFORM_ADMIN", status: "ACTIVE", email, normalizedEmail: email,
        emailVerifiedAt: new Date(), passwordHash: "integration test password hash",
      } });
      await transaction.passkeyCredential.createMany({ data: ["Primary", "Backup"].map((name) => ({
        userId: platform.id, name, credentialId: randomBytes(32), publicKey: randomBytes(64),
      })) });
      const current = await sessionService.issue({
        userId: platform.id, schoolId: null, role: "PLATFORM_ADMIN", passwordAuthenticatedAt: new Date(),
        mfaAuthenticatedAt: new Date(), mfaMethod: "PASSKEY",
      }, transaction);
      const issue = (user: typeof tenant.user) => sessionService.issue({
        userId: user.id, schoolId: user.schoolId, role: user.role, passwordAuthenticatedAt: new Date(),
        mfaAuthenticatedAt: null, mfaMethod: null,
      }, transaction);
      const first = await issue(tenant.user);
      const second = await issue(tenant.user);
      const unaffected = await issue(other.user);
      const recovery = await issueRecoveryEmailProof(transaction, tenant.user);
      const foreignProof = await issueRecoveryEmailProof(transaction, other.user);
      const service = new SchoolSuspensionService(new AccountSessionRepository((_schoolId, operation) => operation(transaction)));

      await expect(service.suspend(tenant.school.id, unaffected.context)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(service.suspend(tenant.school.id, current.context)).resolves.toMatchObject({ status: "SUSPENDED" });
      await expect(service.suspend(tenant.school.id, current.context)).resolves.toMatchObject({ status: "SUSPENDED" });
      await expect(transaction.session.findMany({ where: { schoolId: tenant.school.id } })).resolves.toEqual(
        expect.arrayContaining([first, second].map((session) => expect.objectContaining({
          id: session.context.sessionId, revocationReason: "SECURITY_STATE_CHANGED",
        }))),
      );
      await expect(transaction.session.count({ where: { schoolId: tenant.school.id, revokedAt: null } })).resolves.toBe(0);
      await expect(transaction.session.findUniqueOrThrow({ where: { id: unaffected.context.sessionId } }))
        .resolves.toMatchObject({ revokedAt: null });
      await expect(transaction.authenticationChallenge.findUniqueOrThrow({ where: { id: recovery.challengeId } }))
        .resolves.toMatchObject({ consumedAt: expect.any(Date) });
      await expect(transaction.authenticationFlow.findUniqueOrThrow({ where: { id: foreignProof.flowId } }))
        .resolves.toMatchObject({ consumedAt: null });
      await expect(issue(tenant.user)).rejects.toThrow("A session cannot be issued for this account");
      await expect(transaction.securityEvent.findMany({ where: { schoolId: tenant.school.id, eventType: "school.suspended" } }))
        .resolves.toEqual([expect.objectContaining({ actorUserId: platform.id, metadata: { revokedSessions: 2 } })]);
    });
  });
});
