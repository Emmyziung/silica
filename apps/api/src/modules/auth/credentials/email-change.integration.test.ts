import { randomBytes, randomUUID } from "node:crypto";

import express from "express";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";

import { env } from "../../../config/env.js";
import type { Prisma } from "../../../generated/prisma/client.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { errorHandler } from "../../../middleware/error-handler.js";
import { requestLogger } from "../../../middleware/request-logger.js";
import { generateOpaqueToken } from "../../../shared/crypto/opaque-token.js";
import { emailOutboxCryptography } from "../../email/email-outbox.crypto.js";
import { emailOutboxService } from "../../email/email-outbox.service.js";
import { csrfCookieName } from "../csrf/csrf.constants.js";
import { csrfTokenService } from "../csrf/csrf-token.js";
import { hashPassword } from "../password/password.service.js";
import { issueRecoveryEmailProof } from "../recovery/recovery.integration.helpers.js";
import { createActiveTenantUser, inRolledBackTransaction } from "../sessions/session.integration.helpers.js";
import { sessionCookieName } from "../sessions/session.constants.js";
import { createSessionAuthentication } from "../sessions/session.middleware.js";
import { PrismaSessionRepository, sessionRepository } from "../sessions/session.repository.js";
import { SessionService, sessionService } from "../sessions/session.service.js";
import type { IssuedSession } from "../sessions/session.types.js";
import { AccountSessionRepository } from "./account-session.repository.js";
import { createCredentialRouter } from "./credential.routes.js";
import { EmailChangeService } from "./email-change.service.js";

afterAll(disconnectDatabase);

const currentPassword = "current password in the email change tests";

function fieldsFromEmail(message: Prisma.EmailOutboxMessageGetPayload<Record<string, never>>) {
  return emailOutboxCryptography.reveal(message, {
    encryptedTemplateModel: Buffer.from(message.encryptedTemplateModel),
    encryptionKeyVersion: message.encryptionKeyVersion,
    encryptionNonce: Buffer.from(message.encryptionNonce),
    encryptionTag: Buffer.from(message.encryptionTag),
  });
}

async function readConfirmation(transaction: Prisma.TransactionClient, userId: string, origin: string) {
  const message = await transaction.emailOutboxMessage.findFirstOrThrow({ where: { userId, kind: "EMAIL_CHANGE_NEW" } });
  const { confirmationUrl } = fieldsFromEmail(message);
  const url = new URL(String(confirmationUrl));
  expect(url.origin).toBe(origin);
  expect(url.pathname).toBe("/verify-email-change");
  expect(url.search).toBe("");
  const secret = new URLSearchParams(url.hash.slice(1));
  return {
    newEmail: message.recipientEmail,
    flowId: secret.get("flow"), flowToken: secret.get("flow_token"),
    challengeId: secret.get("challenge"), code: secret.get("challenge_secret"),
  };
}

function emailChangeFor(transaction: Prisma.TransactionClient) {
  return new EmailChangeService({
    repository: new AccountSessionRepository((_schoolId, operation) => operation(transaction)),
    outbox: emailOutboxService,
  });
}

function emailChangeRequests(transaction: Prisma.TransactionClient, session: IssuedSession, origin: string) {
  const sessions = new SessionService({
    generateId: randomUUID, generateToken: generateOpaqueToken, now: () => new Date(),
    repository: new PrismaSessionRepository((_schoolId, operation) => operation(transaction)),
  });
  const authenticate = createSessionAuthentication(() => session.context.schoolId, sessions);
  const app = express();
  app.use(requestLogger, express.json());
  app.use(createCredentialRouter(() => origin, authenticate, undefined, emailChangeFor(transaction)));
  app.use(errorHandler);
  const csrfToken = csrfTokenService.issue({ audience: origin, sessionId: session.context.sessionId });
  const cookie = `${sessionCookieName(env.NODE_ENV)}=${session.token}; ${csrfCookieName(env.NODE_ENV)}=${csrfToken}`;

  return (operation: "request" | "confirm") => request(app)
    .post(`/auth/email/change/${operation}`).set("cookie", cookie).set("origin", origin)
    .set("sec-fetch-site", "same-origin").set("x-csrf-token", csrfToken);
}

describe("verified email changes", () => {
  it("binds the new address to the requesting session, then notifies the previous address and revokes access", async () => {
    const passwordHash = await hashPassword(currentPassword);
    await inRolledBackTransaction(async (transaction) => {
      const { school, user } = await createActiveTenantUser(transaction, "EmailChange");
      const foreign = await createActiveTenantUser(transaction, "ForeignEmailChange");
      const newEmail = foreign.user.normalizedEmail;
      const origin = env.TENANT_APP_ORIGIN_TEMPLATE.replace("{schoolSlug}", school.slug);
      await transaction.user.update({ where: { id: user.id }, data: { passwordHash } });
      const issue = (subject: typeof user) => sessionService.issue({
        userId: subject.id, schoolId: subject.schoolId, role: subject.role,
        passwordAuthenticatedAt: new Date(), mfaAuthenticatedAt: null, mfaMethod: null,
      }, transaction);
      const first = await issue(user);
      const second = await issue(user);
      const unrelated = await issue(foreign.user);
      const recovery = await issueRecoveryEmailProof(transaction, user);
      const service = emailChangeFor(transaction);

      await expect(service.start({ currentPassword: "wrong password", newEmail }, first.context, origin))
        .rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
      await expect(transaction.emailOutboxMessage.count({ where: { userId: user.id } })).resolves.toBe(0);
      const emailRequests = emailChangeRequests(transaction, first, origin);
      await emailRequests("request").send({ currentPassword, newEmail: ` ${newEmail.toUpperCase()} ` })
        .expect(202).expect("cache-control", "no-store");
      await emailRequests("request").send({ currentPassword, newEmail })
        .expect(429).expect("retry-after", /^\d+$/u).expect("cache-control", "no-store");
      await expect(transaction.emailOutboxMessage.count({ where: { userId: user.id } })).resolves.toBe(1);
      const proof = await readConfirmation(transaction, user.id, origin);
      expect(proof.newEmail).toBe(newEmail);
      await expect(transaction.user.findUniqueOrThrow({ where: { id: user.id } }))
        .resolves.toMatchObject({ email: user.email });
      await expect(service.confirm(proof, second.context, origin)).rejects.toMatchObject({ code: "INVALID_EMAIL_CHANGE" });
      await expect(service.confirm({ ...proof, newEmail: "different@example.test" }, first.context, origin))
        .rejects.toMatchObject({ code: "INVALID_EMAIL_CHANGE" });
      await expect(transaction.authenticationChallenge.findUniqueOrThrow({ where: { id: proof.challengeId! } }))
        .resolves.toMatchObject({ consumedAt: null, attemptCount: 1 });

      const confirmed = await emailRequests("confirm").send(proof).expect(200);
      expect(confirmed.body.data).toEqual({ status: "SIGN_IN_REQUIRED" });
      expect(confirmed.headers["set-cookie"]).toEqual([
        expect.stringContaining(`${sessionCookieName(env.NODE_ENV)}=;`),
        expect.stringContaining(`${csrfCookieName(env.NODE_ENV)}=;`),
      ]);
      await expect(service.confirm(proof, first.context, origin)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      await expect(transaction.user.findUniqueOrThrow({ where: { id: user.id } }))
        .resolves.toMatchObject({ email: newEmail, normalizedEmail: newEmail, emailVerifiedAt: expect.any(Date) });
      await expect(transaction.session.count({ where: { userId: user.id, revokedAt: null } })).resolves.toBe(0);
      await expect(transaction.session.findUniqueOrThrow({ where: { id: unrelated.context.sessionId } }))
        .resolves.toMatchObject({ revokedAt: null });
      await expect(transaction.authenticationChallenge.findUniqueOrThrow({ where: { id: recovery.challengeId } }))
        .resolves.toMatchObject({ consumedAt: expect.any(Date) });
      const notice = await transaction.emailOutboxMessage.findFirstOrThrow({ where: { userId: user.id, kind: "EMAIL_CHANGE_CURRENT" } });
      expect(notice.recipientEmail).toBe(user.email);
      expect(fieldsFromEmail(notice)).toEqual({ changedAt: expect.any(String), securityUrl: `${origin}/security` });
      await expect(transaction.securityEvent.findFirstOrThrow({ where: {
        subjectUserId: user.id, eventType: "authentication.email_changed",
      } })).resolves.toMatchObject({ metadata: { revokedSessions: 2 } });
    });
  });

  it("requires recent platform MFA and rolls back the email change if the old-address notification cannot be queued", async () => {
    const passwordHash = await hashPassword(currentPassword);
    await inRolledBackTransaction(async (transaction) => {
      const email = `platform-change-${randomUUID()}@example.test`;
      const user = await transaction.user.create({ data: {
        role: "PLATFORM_ADMIN", status: "ACTIVE", email, normalizedEmail: email, passwordHash, emailVerifiedAt: new Date(),
      } });
      const subject = { userId: user.id, schoolId: null };
      await transaction.passkeyCredential.createMany({
        data: ["Primary", "Backup"].map((name) => ({ ...subject, name, credentialId: randomBytes(32), publicKey: randomBytes(64) })),
      });
      const previousSignIn = new Date(Date.now() - 11 * 60_000);
      const staleIssuer = new SessionService({
        generateId: randomUUID, generateToken: generateOpaqueToken, repository: sessionRepository, now: () => previousSignIn,
      });
      const issue = (proofAt: Date, issuer = sessionService) => issuer.issue({
        ...subject, role: user.role, passwordAuthenticatedAt: proofAt, mfaAuthenticatedAt: proofAt, mfaMethod: "PASSKEY",
      }, transaction);
      const stale = await issue(previousSignIn, staleIssuer);
      const fresh = await issue(new Date());
      const origin = env.PLATFORM_APP_ORIGIN;
      const request = { currentPassword, newEmail: `new-${email}` };
      const service = emailChangeFor(transaction);
      await expect(service.start(request, stale.context, origin))
        .rejects.toMatchObject({ code: "RECENT_AUTHENTICATION_REQUIRED" });
      await service.start(request, fresh.context, origin);
      const proof = await readConfirmation(transaction, user.id, origin);
      const brokenOutbox = new EmailChangeService({
        repository: new AccountSessionRepository(async (_schoolId, operation) => {
          await transaction.$executeRaw`SAVEPOINT email_change_test`;
          try {
            const result = await operation(transaction);
            await transaction.$executeRaw`RELEASE SAVEPOINT email_change_test`;
            return result;
          } catch (error: unknown) {
            await transaction.$executeRaw`ROLLBACK TO SAVEPOINT email_change_test`;
            throw error;
          }
        }),
        outbox: { enqueue: async () => { throw new Error("Outbox unavailable"); } },
      });

      await expect(brokenOutbox.confirm(proof, fresh.context, origin)).rejects.toThrow("Outbox unavailable");
      await expect(transaction.user.findUniqueOrThrow({ where: { id: user.id } })).resolves.toMatchObject({ email });
      await expect(transaction.session.count({ where: { userId: user.id, revokedAt: null } })).resolves.toBe(2);
      await expect(transaction.authenticationChallenge.findUniqueOrThrow({ where: { id: proof.challengeId! } }))
        .resolves.toMatchObject({ consumedAt: null });
      await service.confirm(proof, fresh.context, origin);
      await expect(transaction.session.count({ where: { userId: user.id, revokedAt: null } })).resolves.toBe(0);
    });
  });
});
