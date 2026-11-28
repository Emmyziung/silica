import { randomUUID } from "node:crypto";

import express from "express";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";

import { env } from "../../config/env.js";
import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";
import { errorHandler } from "../../middleware/error-handler.js";
import { csrfCookieName } from "../auth/csrf/csrf.constants.js";
import { csrfTokenService } from "../auth/csrf/csrf-token.js";
import { inRolledBackTransaction } from "../auth/sessions/session.integration.helpers.js";
import { readAuthenticationEmailProof, timedAuthenticationEmailServices } from "../email/authentication-email.integration.helpers.js";
import { buildPlatformAuthenticationLink } from "../email/email-link.js";
import { emailOutboxService } from "../email/email-outbox.service.js";
import { InvalidSchoolEmailVerificationError } from "./registration.errors.js";
import { PrismaSchoolRegistrationRepository } from "./registration.repository.js";
import { createRegistrationRouter } from "./registration.routes.js";
import { SchoolRegistrationService } from "./registration.service.js";

afterAll(disconnectDatabase);

describe("school verification resends", () => {
  it("returns a uniform response and replaces the pending proof at the one-minute boundary", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const issuedAt = Date.now();
      let observedAt = new Date(issuedAt);
      const now = () => observedAt;
      const origin = env.PLATFORM_APP_ORIGIN;
      const service = new SchoolRegistrationService({
        acceptPassword: async (candidate) => String(candidate),
        hashAcceptedPassword: async () => "integration testing password hash",
        buildVerificationLink: buildPlatformAuthenticationLink, emailOutboxService,
        repository: new PrismaSchoolRegistrationRepository((operation) => operation(transaction)),
        now, generateId: randomUUID, ...timedAuthenticationEmailServices(now),
      });
      const schoolSlug = `resend-${randomUUID()}`;
      const email = `${schoolSlug}@example.test`;
      const { schoolId } = await service.register({
        school: { slug: schoolSlug, name: "Verification resend school", timezone: "Africa/Lagos" },
        administrator: { email, password: "a password for our verification resend integration test" },
      }, { csrfVerified: true });
      const getMessages = () => transaction.emailOutboxMessage.findMany({ where: { schoolId, kind: "SCHOOL_EMAIL_VERIFICATION" } });
      const [initial] = await getMessages();
      if (!initial) throw new Error("Expected the original verification message.");
      const { proof: original } = readAuthenticationEmailProof(initial, "verificationUrl");

      const app = express();
      app.use(express.json(), createRegistrationRouter(() => origin, service, undefined, service), errorHandler);
      const csrfToken = csrfTokenService.issue({ audience: origin, sessionId: null });
      const resend = (slug: string, address: string) => request(app).post("/schools/resend-verification")
        .set("cookie", `${csrfCookieName(env.NODE_ENV)}=${csrfToken}`).set("origin", origin)
        .set("sec-fetch-site", "same-origin").set("x-csrf-token", csrfToken).send({ schoolSlug: slug, email: address });
      const unknown = (await resend("no-matching-school", email).expect(202)).body;
      observedAt = new Date(issuedAt + 59_000);
      await resend(schoolSlug, email).expect(202, unknown).expect("cache-control", "no-store");
      await expect(getMessages()).resolves.toHaveLength(1);

      observedAt = new Date(issuedAt + 60_000);
      await resend(schoolSlug, "wrong-address@example.test").expect(202, unknown);
      await resend(schoolSlug, ` ${email.toUpperCase()} `).expect(202, unknown);
      const messages = await getMessages();
      expect(messages).toHaveLength(2);
      const replacement = messages.find(({ id }) => id !== initial.id);
      if (!replacement) throw new Error("Expected a replacement verification email.");
      const link = readAuthenticationEmailProof(replacement, "verificationUrl");
      expect(link.url.origin).toBe(origin);
      expect(link.url.search).toBe("");
      expect(replacement.recipientEmail).toBe(email);
      await expect(service.verifyEmail(original)).rejects.toBeInstanceOf(InvalidSchoolEmailVerificationError);
      await expect(service.verifyEmail(link.proof)).resolves.toMatchObject({ schoolId, status: "PENDING_PLATFORM_APPROVAL" });
      await resend(schoolSlug, email).expect(202, unknown);
      await expect(getMessages()).resolves.toHaveLength(2);
      await expect(transaction.securityEvent.count({ where: { schoolId, eventType: "school.registration_email_resent" } })).resolves.toBe(1);
    });
  });
});
