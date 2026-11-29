import { randomBytes, randomUUID } from "node:crypto";

import request from "supertest";

import { createApp } from "../../../app.js";
import { env } from "../../../config/env.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { withTenantTransaction, type TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { csrfCookieName } from "../../auth/csrf/csrf.constants.js";
import { csrfTokenService } from "../../auth/csrf/csrf-token.js";
import { sessionCookieName } from "../../auth/sessions/session.constants.js";
import { sessionService } from "../../auth/sessions/session.service.js";
import type { IssuedSession } from "../../auth/sessions/session.types.js";

type Actor = { schoolId: string | null; role: "PLATFORM_ADMIN" | "SCHOOL_ADMIN" | "TEACHER"; email: string };
type Method = "get" | "post" | "put" | "delete";
export async function issueSession({ schoolId, role, email }: Actor, recoveryCode = false) {
  const now = new Date();
  const seed = async (db: TenantTransaction) => {
    const user = await db.user.create({ data: { schoolId, role, email, normalizedEmail: email, status: "ACTIVE",
      emailVerifiedAt: now, passwordHash: "synthetic-result-entry-fixture" } });
    const requiredPasskeys = role === "PLATFORM_ADMIN" ? 2 : role === "SCHOOL_ADMIN" ? 1 : 0;
    for (let index = 1; index <= requiredPasskeys; index++) {
      await db.passkeyCredential.create({ data: { schoolId, userId: user.id, name: `Fixture passkey ${index}`,
        publicKey: randomBytes(32), credentialId: randomBytes(32) } });
    }
    const authentication = {
      schoolId, userId: user.id, role, passwordAuthenticatedAt: now,
      mfaAuthenticatedAt: role === "TEACHER" ? null : now,
    };
    const issued = await sessionService.issue({ ...authentication,
      mfaMethod: role === "TEACHER" ? null : "PASSKEY" }, db);
    const alternate = recoveryCode
      ? await sessionService.issue({ ...authentication, mfaMethod: "RECOVERY_CODE" }, db) : null;
    return { userId: user.id, issued, alternate };
  };
  return schoolId ? withTenantTransaction(schoolId, seed) : managementDatabase.$transaction(seed);
}

export function client(issued: IssuedSession, slug?: string) {
  const api = request(createApp({ allowDevelopmentTenantHeader: true }));
  const origin = slug ? env.TENANT_APP_ORIGIN_TEMPLATE.replace("{schoolSlug}", slug) : env.PLATFORM_APP_ORIGIN;
  const csrf = csrfTokenService.issue({ audience: origin, sessionId: issued.context.sessionId });
  return (method: Method, path: string, withCsrf = true) => {
    const operation = api[method](`/api/v1/${slug ? "academic" : "platform"}${path}`)
      .set("origin", origin).set("sec-fetch-site", "same-origin")
      .set("cookie", `${sessionCookieName(env.NODE_ENV)}=${issued.token}; ${csrfCookieName(env.NODE_ENV)}=${csrf}`);
    if (slug) operation.set("x-school-slug", slug);
    if (withCsrf) operation.set("x-csrf-token", csrf);
    return operation;
  };
}

export function schoolFixture() {
  return managementDatabase.school.create({ data: {
    name: "Result Entry Test School", slug: `results-${randomUUID()}`, status: "ACTIVE", timezone: "Africa/Lagos",
  } });
}

export async function publish(admin: ReturnType<typeof client>, kind: "assessment" | "grading", input: object) {
  const created = await admin("post", `/${kind}-schemes`).send(input).expect(201);
  const id: string = created.body.data.id;
  await admin("post", `/${kind}-schemes/${id}/publish`).send({}).expect(200);
  return id;
}
