import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { env } from "../../config/env.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../infrastructure/database/tenant-transaction.js";
import { generateOpaqueToken } from "../../shared/crypto/opaque-token.js";
import { sessionRepository } from "../auth/sessions/session.repository.js";
import { SessionService, sessionService } from "../auth/sessions/session.service.js";
import { readAuthenticationEmailProof, timedAuthenticationEmailServices } from "../email/authentication-email.integration.helpers.js";
import { buildTenantAuthenticationLink } from "../email/email-link.js";
import { emailOutboxService } from "../email/email-outbox.service.js";
import { InvalidAccountActivationError, TenantUserInvitationDeniedError } from "./tenant-user.errors.js";
import { PrismaTenantUserRepository } from "./tenant-user.repository.js";
import { TenantUserService } from "./tenant-user.service.js";

afterAll(disconnectDatabase);

describe("tenant invitation resends", () => {
  it("uses tenant-scoped credentials to replace one pending invite and requires step-up for administrator invites", async () => {
    const suffix = randomUUID();
    const schools = await managementDatabase.school.createManyAndReturn({ data: ["own", "other"].map((name) => ({
      name, slug: `${name}-${suffix}`, timezone: "Africa/Lagos", status: "ACTIVE",
    })) });
    const school = schools.find(({ name }) => name === "own");
    const other = schools.find(({ name }) => name === "other");
    if (!school || !other) throw new Error("Expected both test schools.");
    const foreignEmail = `foreign-${suffix}@example.test`;
    const foreign = await managementDatabase.user.create({ data: {
      schoolId: other.id, role: "TEACHER", status: "INVITED", email: foreignEmail, normalizedEmail: foreignEmail,
    } });

    try {
      const rollback = new Error("ROLL_BACK_TENANT_RESEND_TEST");
      await expect(withTenantTransaction(school.id, async (transaction) => {
        const startedAt = Date.now();
        let observedAt = new Date(startedAt);
        const now = () => observedAt;
        const actorEmail = `actor-${suffix}@example.test`;
        const actor = await transaction.user.create({ data: {
          schoolId: school.id, role: "SCHOOL_ADMIN", status: "ACTIVE", email: actorEmail, normalizedEmail: actorEmail,
          emailVerifiedAt: now(), passwordHash: "integration test password hash",
        } });
        await transaction.passkeyCredential.create({ data: {
          userId: actor.id, schoolId: school.id, name: "Invitation administrator key",
          credentialId: randomBytes(32), publicKey: randomBytes(64),
        } });
        const olderProof = new Date(startedAt - 11 * 60_000);
        const staleIssuer = new SessionService({
          generateId: randomUUID, generateToken: generateOpaqueToken, repository: sessionRepository, now: () => olderProof,
        });
        const authorize = async (at: Date, issuer = sessionService) => {
          const { context } = await issuer.issue({
            userId: actor.id, schoolId: school.id, role: "SCHOOL_ADMIN",
            passwordAuthenticatedAt: at, mfaAuthenticatedAt: at, mfaMethod: "PASSKEY",
          }, transaction);
          return { schoolId: school.id, actorUserId: actor.id, sessionId: context.sessionId };
        };
        const fresh = await authorize(now());
        const stale = await authorize(olderProof, staleIssuer);
        const service = new TenantUserService({
          acceptPassword: async (candidate) => String(candidate), hashAcceptedPassword: async () => "activation test hash",
          buildActivationLink: buildTenantAuthenticationLink, emailOutboxService, now, generateId: randomUUID,
          repository: new PrismaTenantUserRepository((operation) => operation(transaction)), ...timedAuthenticationEmailServices(now),
        });
        const teacherEmail = `teacher-${suffix}@example.test`;
        const teacher = await service.invite({ email: teacherEmail, role: "TEACHER" }, fresh);
        const admin = await service.invite({ email: `admin-${suffix}@example.test`, role: "SCHOOL_ADMIN" }, fresh);
        const getMessages = () => transaction.emailOutboxMessage.findMany({ where: { userId: teacher.userId, kind: "ACCOUNT_ACTIVATION" } });
        const [initial] = await getMessages();
        if (!initial) throw new Error("Expected the original invitation.");
        const { proof: original } = readAuthenticationEmailProof(initial, "activationUrl");

        observedAt = new Date(startedAt + 59_000);
        await expect(service.resendActivation(teacher.userId, fresh))
          .rejects.toMatchObject({ code: "RATE_LIMITED", retryAfterSeconds: 1 });
        await expect(getMessages()).resolves.toHaveLength(1);
        observedAt = new Date(startedAt + 60_000);
        await expect(service.resendActivation(foreign.id, fresh)).rejects.toMatchObject({ code: "NOT_FOUND" });
        await expect(service.resendActivation(admin.userId, stale)).rejects.toBeInstanceOf(TenantUserInvitationDeniedError);
        await expect(service.resendActivation(teacher.userId, fresh)).resolves.toEqual({ userId: teacher.userId, status: "INVITED" });

        const messages = await getMessages();
        const replacement = messages.find((message) => message.id !== initial.id);
        if (!replacement) throw new Error("Expected a replacement invitation.");
        expect(messages).toHaveLength(2);
        expect(replacement.recipientEmail).toBe(teacherEmail);
        const link = readAuthenticationEmailProof(replacement, "activationUrl");
        expect(link.url.origin).toBe(env.TENANT_APP_ORIGIN_TEMPLATE.replace("{schoolSlug}", school.slug));
        expect(link.url.search).toBe("");
        const activate = (proof: typeof original) => service.activate(
          { ...proof, password: "a sufficiently long invitation test password" }, { csrfVerified: true }, school.id,
        );
        await expect(activate(original)).rejects.toBeInstanceOf(InvalidAccountActivationError);
        await expect(activate(link.proof)).resolves.toMatchObject({ userId: teacher.userId, status: "ACTIVE" });
        await expect(service.resendActivation(teacher.userId, fresh)).rejects.toMatchObject({ code: "NOT_FOUND" });
        await expect(transaction.securityEvent.count({ where: {
          schoolId: school.id, subjectUserId: teacher.userId, eventType: "tenant_user.activation_resent",
        } })).resolves.toBe(1);
        throw rollback;
      })).rejects.toBe(rollback);
    } finally {
      await managementDatabase.user.delete({ where: { id: foreign.id } });
      await managementDatabase.school.deleteMany({ where: { id: { in: schools.map(({ id }) => id) } } });
    }
  });
});
