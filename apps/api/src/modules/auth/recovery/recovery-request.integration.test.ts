import express from "express";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";

import { env } from "../../../config/env.js";
import { AuthenticationFlowPurpose, EmailOutboxKind } from "../../../generated/prisma/enums.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { errorHandler } from "../../../middleware/error-handler.js";
import { requestLogger } from "../../../middleware/request-logger.js";
import { emailOutboxCryptography } from "../../email/email-outbox.crypto.js";
import { emailOutboxService } from "../../email/email-outbox.service.js";
import { authenticationChallengeService } from "../challenges/authentication-challenge.service.js";
import { csrfCookieName } from "../csrf/csrf.constants.js";
import { csrfTokenService } from "../csrf/csrf-token.js";
import { authenticationFlowService } from "../flows/authentication-flow.service.js";
import { createActiveTenantUser, inRolledBackTransaction } from "../sessions/session.integration.helpers.js";
import { tenantRecoveryScope } from "./recovery-request.controller.js";
import { RecoveryRequestRepository } from "./recovery-request.repository.js";
import { createRecoveryRequestRouter } from "./recovery-request.routes.js";
import { RecoveryRequestService } from "./recovery-request.service.js";

afterAll(disconnectDatabase);

describe("account recovery requests", () => {
  it("returns the same response for other tenants, missing accounts, and a matching account", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const own = await createActiveTenantUser(transaction, "RecoveryOwn");
      const other = await createActiveTenantUser(transaction, "RecoveryOther");
      const service = new RecoveryRequestService({
        repository: new RecoveryRequestRepository((_schoolId, operation) => operation(transaction)),
        flows: authenticationFlowService,
        challenges: authenticationChallengeService,
        outbox: emailOutboxService,
      });
      const origin = env.TENANT_APP_ORIGIN_TEMPLATE.replace("{schoolSlug}", own.school.slug);
      const app = express();
      app.use(requestLogger, express.json(), (req, _res, next) => {
        req.tenant = { id: own.school.id, slug: own.school.slug, name: own.school.name, timezone: own.school.timezone };
        next();
      });
      app.use(createRecoveryRequestRouter({ resolveOrigin: () => origin, resolveScope: tenantRecoveryScope, service }));
      app.use(errorHandler);

      const csrfToken = csrfTokenService.issue({ audience: origin, sessionId: null });
      const submit = (email: string) => request(app)
        .post("/auth/recovery/request")
        .set("cookie", `${csrfCookieName(env.NODE_ENV)}=${csrfToken}`)
        .set("origin", origin)
        .set("sec-fetch-site", "same-origin")
        .set("x-csrf-token", csrfToken)
        .send({ email });

      await request(app).post("/auth/recovery/request").send({ email: own.user.email }).expect(403);
      const missing = await submit("missing@example.test").expect(202);
      const wrongTenant = await submit(other.user.email).expect(202);
      const local = await submit(` ${own.user.email.toUpperCase()} `).expect(202).expect("cache-control", "no-store");
      expect(local.body).toEqual({ data: { status: "RECOVERY_REQUEST_ACCEPTED" } });
      expect(wrongTenant.body).toEqual(local.body);
      expect(missing.body).toEqual(local.body);
      await submit(own.user.email).expect(202, local.body);
      await expect(service.request({ email: own.user.email }, { schoolId: null }))
        .resolves.toEqual(local.body.data);

      const outbox = await transaction.emailOutboxMessage.findMany({
        where: { kind: EmailOutboxKind.PASSWORD_RECOVERY, userId: { in: [own.user.id, other.user.id] } },
      });
      expect(outbox).toHaveLength(1);
      const [message] = outbox;
      if (!message) {
        throw new Error("Expected the matching tenant's recovery message.");
      }
      expect(message).toMatchObject({ userId: own.user.id, schoolId: own.school.id, recipientEmail: own.user.email });
      const model = emailOutboxCryptography.reveal(message, {
        encryptedTemplateModel: Buffer.from(message.encryptedTemplateModel),
        encryptionKeyVersion: message.encryptionKeyVersion,
        encryptionNonce: Buffer.from(message.encryptionNonce),
        encryptionTag: Buffer.from(message.encryptionTag),
      });
      const link = new URL(String(model.recoveryUrl));
      expect(link.origin).toBe(origin);
      expect(link.pathname).toBe("/reset-password");
      expect(link.search).toBe("");
      const fragment = new URLSearchParams(link.hash.slice(1));
      const flow = await transaction.authenticationFlow.findFirstOrThrow({
        where: { userId: own.user.id, purpose: AuthenticationFlowPurpose.ACCOUNT_RECOVERY },
      });
      expect(fragment.get("flow")).toBe(flow.id);
      expect(fragment.get("flow_token")).toHaveLength(43);
      expect(flow.expiresAt.getTime() - flow.createdAt.getTime()).toBe(15 * 60_000);
    });
  });
});
