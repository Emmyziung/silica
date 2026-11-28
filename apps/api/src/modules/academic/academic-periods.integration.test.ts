import { randomUUID } from "node:crypto";

import type { RequestHandler } from "express";
import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";

import { createApp } from "../../app.js";
import { env } from "../../config/env.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";
import type { TenantTransaction } from "../../infrastructure/database/tenant-transaction.js";
import { csrfCookieName } from "../auth/csrf/csrf.constants.js";
import { csrfTokenService } from "../auth/csrf/csrf-token.js";

const { testTransactions } = vi.hoisted(() => ({ testTransactions: new Map<string, TenantTransaction>() }));

vi.mock("../../infrastructure/database/tenant-transaction.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../infrastructure/database/tenant-transaction.js")>();
  return {
    ...actual,
    withTenantTransaction<T>(schoolId: string, operation: (transaction: TenantTransaction) => Promise<T>) {
      const transaction = testTransactions.get(schoolId);
      return transaction ? operation(transaction) : actual.withTenantTransaction(schoolId, operation);
    },
  };
});

const period = { name: "2026/2027", startsOn: "2026-09-01", endsOn: "2027-07-30" };
const firstTerm = { name: "First Term", startsOn: "2026-09-01", endsOn: "2026-12-15" };

async function temporarySchool() {
  return managementDatabase.school.create({ data: {
    name: "Academic Period School",
    slug: `calendar-${randomUUID()}`,
    status: "ACTIVE",
    timezone: "Africa/Lagos",
  } });
}

function calendarClient(school: { id: string; slug: string }, role: "SCHOOL_ADMIN" | "TEACHER" = "SCHOOL_ADMIN") {
  const sessionId = randomUUID();
  const userId = randomUUID();
  const authenticate: RequestHandler = (req, _res, next) => {
    req.auth = { schoolId: school.id, sessionId, userId, role,
      passwordAuthenticatedAt: new Date().toISOString(), mfaAuthenticatedAt: null, mfaMethod: null };
    next();
  };
  const client = request(createApp({ allowDevelopmentTenantHeader: true, tenantAuthentication: authenticate }));
  const origin = env.TENANT_APP_ORIGIN_TEMPLATE.replace("{schoolSlug}", school.slug);
  const token = csrfTokenService.issue({ audience: origin, sessionId });
  return (method: "get" | "post" | "patch", path: string) => client[method](`/api/v1/academic${path}`)
    .set("x-school-slug", school.slug).set("origin", origin).set("sec-fetch-site", "same-origin")
    .set("cookie", `${csrfCookieName(env.NODE_ENV)}=${token}`).set("x-csrf-token", token);
}

afterAll(disconnectDatabase);

describe("academic periods", () => {
  it("allows a school admin to create a session and run a term through its lifecycle", async () => {
    const school = await temporarySchool();
    const { withTenantTransaction } = await vi.importActual<typeof import("../../infrastructure/database/tenant-transaction.js")>(
      "../../infrastructure/database/tenant-transaction.js",
    );
    const rollback = new Error("Rollback academic period fixtures");
    try {
      await expect(withTenantTransaction(school.id, async (transaction) => {
        testTransactions.set(school.id, transaction);
        const api = calendarClient(school);
        await api("post", "/sessions").send({ ...period, schoolId: randomUUID() }).expect(400);
        const session = await api("post", "/sessions").send(period).expect(201);
        const academicSessionId = session.body.data.id;
        await api("post", "/terms").send({ ...firstTerm, startsOn: "2026-08-01", academicSessionId }).expect(400);
        const term = await api("post", "/terms").send({ ...firstTerm, academicSessionId }).expect(201);
        const termId = term.body.data.id;
        expect(term.body.data).toMatchObject({ status: "DRAFT", startsOn: firstTerm.startsOn });
        await api("post", `/terms/${termId}/close`).send({}).expect(409);
        await api("post", `/terms/${termId}/activate`).send({}).expect(200);
        await api("patch", `/terms/${termId}`).send({ name: "New name" }).expect(409);
        await api("post", `/terms/${termId}/close`).send({}).expect(200);
        await api("post", `/terms/${termId}/activate`).send({}).expect(409);
        const history = await api("get", `/terms?academicSessionId=${academicSessionId}`).expect(200);
        expect(history.body.data).toMatchObject([{ id: termId, status: "CLOSED" }]);
        await api("patch", `/sessions/${academicSessionId}`).send({ startsOn: "2026-10-01" }).expect(409);
        const nextTerm = await api("post", "/terms").send({
          academicSessionId, name: "Second Term", startsOn: "2027-01-01", endsOn: "2027-03-31",
        }).expect(201);
        const lastTerm = await api("post", "/terms").send({
          academicSessionId, name: "Third Term", startsOn: "2027-04-01", endsOn: "2027-07-15",
        }).expect(201);
        await api("post", `/terms/${nextTerm.body.data.id}/activate`).send({}).expect(200);
        await api("post", `/terms/${lastTerm.body.data.id}/activate`).send({}).expect(409);
        throw rollback;
      })).rejects.toBe(rollback);
    } finally {
      testTransactions.delete(school.id);
      await managementDatabase.school.delete({ where: { id: school.id } });
    }
  });

  it("requires authentication and the school administrator role", async () => {
    const school = await temporarySchool();
    try {
      await request(createApp({ allowDevelopmentTenantHeader: true }))
        .get("/api/v1/academic/sessions").set("x-school-slug", school.slug).expect(401);
      await calendarClient(school, "TEACHER")("get", "/sessions").expect(403);
    } finally {
      await managementDatabase.school.delete({ where: { id: school.id } });
    }
  });
});
