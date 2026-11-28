import { randomUUID } from "node:crypto";

import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";

import { createApp } from "../../../app.js";
import { env } from "../../../config/env.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { generateOpaqueToken } from "../../../shared/crypto/opaque-token.js";
import { VersionedHmacKeyRing } from "../../../shared/crypto/versioned-hmac.js";
import { sessionCookieName } from "../sessions/session.constants.js";
import { createActiveTenantUser, inRolledBackTransaction } from "../sessions/session.integration.helpers.js";
import { createSessionAuthentication, tenantSessionSchool } from "../sessions/session.middleware.js";
import { PrismaSessionRepository } from "../sessions/session.repository.js";
import { sessionService, SessionService } from "../sessions/session.service.js";
import { BoundaryAuditService } from "./boundary-audit.js";

afterAll(disconnectDatabase);

const keyRing = new VersionedHmacKeyRing(`v1=${Buffer.alloc(32, 119).toString("base64url")}`);

describe("security audit for rejected requests", () => {
  it("samples by normalized address, reason, and trusted scope without retaining raw request data", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const { school } = await createActiveTenantUser(transaction, "AuditTenant");
      let observedAt = new Date("2026-11-28T12:01:05.000Z");
      const audit = new BoundaryAuditService({
        runTransaction: (_schoolId, operation) => operation(transaction), keyRing, now: () => observedAt,
      });
      await audit.record({ reason: "tenant_session_rejected", schoolId: school.id, address: "192.0.2.132" });
      await audit.record({ reason: "tenant_session_rejected", schoolId: school.id, address: "::ffff:192.0.2.132" });
      await audit.record({ reason: "postmark_authentication_rejected", schoolId: null, address: "192.0.2.132" });
      await audit.record({ reason: "postmark_payload_rejected", schoolId: null, address: "192.0.2.132" });
      observedAt = new Date("2026-11-28T12:02:00.000Z");
      await audit.record({ reason: "tenant_session_rejected", schoolId: school.id, address: "192.0.2.132" });

      const events = await transaction.securityEvent.findMany({ where: {
        eventType: { in: ["tenant.context_rejected", "email.webhook_rejected"] },
        ipDigest: Uint8Array.from(keyRing.digestWithActiveKey(Buffer.from(JSON.stringify([
          "silica-auth-rate-limit-v1", "audit.ip", null, "192.0.2.132",
        ]))).digest),
      } });
      expect(events).toHaveLength(4);
      expect(events.filter(({ schoolId }) => schoolId === school.id)).toHaveLength(2);
      for (const event of events) {
        expect(event).toMatchObject({ outcome: "FAILURE", actorUserId: null, subjectUserId: null, sessionId: null });
        expect(event.ipDigest?.byteLength).toBe(32);
        expect(Object.keys(event.metadata as object)).toEqual(["reason"]);
      }
    });
  });

  it("rejects a cookie from another school without exposing the original school or token", async () => {
    await inRolledBackTransaction(async (transaction) => {
      const { school: first, user } = await createActiveTenantUser(transaction, "AuditFirst");
      const { school: second } = await createActiveTenantUser(transaction, "AuditSecond");
      const issued = await sessionService.issue({
        userId: user.id, role: user.role, schoolId: first.id, passwordAuthenticatedAt: new Date(),
        mfaAuthenticatedAt: null, mfaMethod: null,
      }, transaction);
      const sessions = new SessionService({
        generateToken: generateOpaqueToken, generateId: randomUUID, now: () => new Date(),
        repository: new PrismaSessionRepository((_schoolId, operation) => operation(transaction)),
      });
      const audit = new BoundaryAuditService({
        runTransaction: (_schoolId, operation) => operation(transaction), keyRing, now: () => new Date(),
      });
      const app = createApp({
        allowDevelopmentTenantHeader: true, boundaryAudit: audit,
        schoolRepository: { findActiveBySlug: async () => second },
        tenantAuthentication: createSessionAuthentication(tenantSessionSchool, sessions, audit),
      });
      const response = await request(app).get("/api/v1/auth/sessions").set("x-school-slug", second.slug)
        .set("cookie", `${sessionCookieName(env.NODE_ENV)}=${issued.token}`).expect(401);

      expect(response.body.error).toMatchObject({ code: "UNAUTHORIZED" });
      const event = await transaction.securityEvent.findFirstOrThrow({ where: { schoolId: second.id, eventType: "tenant.context_rejected" } });
      expect(event).toMatchObject({
        schoolId: second.id, actorUserId: null, subjectUserId: null, sessionId: null,
        metadata: { reason: "tenant_session_rejected" },
      });
      expect(JSON.stringify(event)).not.toContain(issued.token);
      expect(JSON.stringify(event)).not.toContain(first.id);
      await expect(sessions.resolve(issued.token, first.id)).resolves.toMatchObject({ userId: user.id });
    });
  });
});
