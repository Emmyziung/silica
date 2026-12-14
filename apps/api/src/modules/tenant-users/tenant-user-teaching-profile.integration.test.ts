import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";

import { managementDatabase } from "../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../infrastructure/database/tenant-transaction.js";
import { sessionService } from "../auth/sessions/session.service.js";
import { TenantUserAccessRepository } from "./tenant-user-access.repository.js";
import { TenantUserAccessService } from "./tenant-user-access.service.js";

afterAll(disconnectDatabase);

it("creates a teaching profile with an admin demotion and retains it through promotion and demotion", async () => {
  const school = await managementDatabase.school.create({ data: {
    status: "ACTIVE", name: "Staff profile school", slug: `staff-role-${randomUUID()}`, timezone: "Africa/Lagos",
  } });
  const schoolId = school.id;
  const rollback = new Error("Roll back staff profile fixtures");
  try {
    await expect(withTenantTransaction(schoolId, async (transaction) => {
      const now = new Date();
      async function administrator(email: string) {
        const user = await transaction.user.create({ data: {
          schoolId, role: "SCHOOL_ADMIN", status: "ACTIVE", email, normalizedEmail: email,
          passwordHash: "staff-profile-test-password", emailVerifiedAt: now,
        } });
        await transaction.passkeyCredential.create({ data: {
          schoolId, userId: user.id, name: "Test passkey", credentialId: randomBytes(32), publicKey: randomBytes(64),
        } });
        return user;
      }
      const actor = await administrator("actor@example.test");
      const target = await administrator("target@example.test");
      const current = await sessionService.issue({
        schoolId, userId: actor.id, role: "SCHOOL_ADMIN", passwordAuthenticatedAt: now, mfaAuthenticatedAt: now, mfaMethod: "PASSKEY",
      }, transaction);
      const service = new TenantUserAccessService(new TenantUserAccessRepository((_schoolId, operate) => operate(transaction)));
      const subject = { schoolId, userId: target.id };
      const profile = () => transaction.academicStaff.findUnique({ where: { schoolId_userId: subject } });
      await expect(service.changeRole(target.id, { role: "TEACHER" }, current.context)).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(await profile()).toBeNull();
      await expect(service.changeRole(target.id, { role: "TEACHER", displayName: "New teacher" }, current.context))
        .resolves.toMatchObject({ role: "TEACHER", status: "ACTIVE" });
      const original = await profile();
      expect(original).toMatchObject({ displayName: "New teacher" });
      await expect(service.changeRole(target.id, { role: "SCHOOL_ADMIN" }, current.context))
        .resolves.toMatchObject({ role: "SCHOOL_ADMIN", status: "PENDING_VERIFICATION" });
      expect(await profile()).toEqual(original);
      await transaction.passkeyCredential.create({ data: {
        ...subject, name: "New admin passkey", credentialId: randomBytes(32), publicKey: randomBytes(64),
      } });
      await transaction.user.update({ where: { id: target.id }, data: { status: "ACTIVE" } });
      await expect(service.changeRole(target.id, { role: "TEACHER" }, current.context))
        .resolves.toMatchObject({ role: "TEACHER", status: "ACTIVE" });
      expect(await profile()).toEqual(original);
      throw rollback;
    })).rejects.toBe(rollback);
  } finally {
    await managementDatabase.school.delete({ where: { id: schoolId } });
  }
});
