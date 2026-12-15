import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { env } from "../../config/env.js";
import { database, managementDatabase } from "../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";
import { client, issueSession } from "../academic/results/academic-result-workflow.fixture.js";
import { csrfCookieName } from "../auth/csrf/csrf.constants.js";
import { csrfTokenService } from "../auth/csrf/csrf-token.js";
import { readAuthenticationEmailModel } from "../email/authentication-email.integration.helpers.js";

afterAll(disconnectDatabase);

describe("school application operations", () => {
  it("serializes decisions and enforces operator, applicant proof, and school boundaries", async () => {
    const suffix = randomUUID();
    const applicant = await managementDatabase.$transaction(async (transaction) => {
      const school = await transaction.school.create({ data: { name: "School operations fixture", slug: `operations-${suffix}`,
        timezone: "Africa/Lagos", status: "PENDING_PLATFORM_APPROVAL" } });
      const email = `applicant-${suffix}@example.test`;
      const admin = await transaction.user.create({ data: { schoolId: school.id, role: "SCHOOL_ADMIN",
        status: "PENDING_VERIFICATION", email, normalizedEmail: email, emailVerifiedAt: new Date(), passwordHash: "fixture password hash" } });
      await transaction.school.update({ where: { id: school.id }, data: { initialAdministratorId: admin.id } });
      return { school, email, admin };
    });
    const operator = await issueSession({ email: `operator-${suffix}@example.test`, schoolId: null, role: "PLATFORM_ADMIN" }, true);
    if (!operator.alternate) throw new Error("Expected a recovery-code session.");
    const platform = client(operator.issued);
    const alternate = client(operator.alternate);
    const schoolPath = `/schools/${applicant.school.id}`;
    const csrf = csrfTokenService.issue({ audience: env.PUBLIC_APP_ORIGIN, sessionId: null });
    const publicAction = (path: string, body: object) => request(createApp()).post(`/api/v1/public/schools/${path}`)
      .set("host", new URL(env.PUBLIC_APP_ORIGIN).host).set("origin", env.PUBLIC_APP_ORIGIN).set("sec-fetch-site", "same-origin")
      .set("cookie", `${csrfCookieName(env.NODE_ENV)}=${csrf}`).set("x-csrf-token", csrf).send(body);

    await alternate("post", `${schoolPath}/reject`).send({ reason: "Please confirm the school address." }).expect(403);
    await platform("post", `${schoolPath}/reject`, false).send({ reason: "Please confirm the school address." }).expect(403);
    const reasons = await Promise.all([1, 2].map(() => platform("post", `${schoolPath}/reject`)
      .send({ reason: "Please confirm the school address." })));
    expect(reasons.map(({ status }) => status).sort()).toEqual([200, 409]);
    const rejected = await managementDatabase.emailOutboxMessage.findFirstOrThrow({ where: {
      schoolId: applicant.school.id, kind: "SCHOOL_APPLICATION_REJECTED",
    } });
    const template = readAuthenticationEmailModel(rejected);
    expect(template.reason).toBe("Please confirm the school address.");
    expect(typeof template.reopenUrl).toBe("string");
    const link = new URL(String(template.reopenUrl));
    expect(link.origin).toBe(env.PUBLIC_APP_ORIGIN);
    expect(link.search).toBe("");
    const token = new URLSearchParams(link.hash.slice(1)).get("token");
    await publicAction("request-reopening", { token, note: "The registered address is correct." }).expect(201);
    await publicAction("request-reopening", { token, note: "Replay" }).expect(400);
    const missing = await publicAction("resend-decision", { schoolSlug: applicant.school.slug, email: "missing@example.test" }).expect(202);
    await publicAction("resend-decision", { schoolSlug: applicant.school.slug, email: applicant.email }).expect(202, missing.body);
    const list = await platform("get", `/schools?queue=reopening&search=${suffix}`).expect(200);
    expect(list.body.data.map((school: { id: string }) => school.id)).toEqual([applicant.school.id]);
    const detail = await platform("get", schoolPath).expect(200);
    expect(detail.body.data.rejection.requestNote).toBe("The registered address is correct.");
    expect(detail.body.data.rejection).not.toHaveProperty("tokenDigest");
    const requestId = detail.body.data.rejection.id;
    await platform("post", `${schoolPath}/reopening/${requestId}`).send({ decision: "REOPEN" }).expect(200);
    await platform("post", `${schoolPath}/reopening/${requestId}`).send({ decision: "REOPEN" }).expect(409);
    await platform("post", `${schoolPath}/approve`).send({}).expect(200);
    const approved = await managementDatabase.emailOutboxMessage.findFirstOrThrow({ where: {
      schoolId: applicant.school.id, kind: "SCHOOL_APPLICATION_APPROVED",
    } });
    expect(readAuthenticationEmailModel(approved).signInUrl).toBe(
      env.TENANT_APP_ORIGIN_TEMPLATE.replace("{schoolSlug}", applicant.school.slug) + "/staff/sign-in");
    await expect(database.schoolApplicationRejection.findMany()).rejects.toThrow();
    const staff = await issueSession({ email: `staff-${suffix}@example.test`, schoolId: applicant.school.id, role: "TEACHER" });
    await client(staff.issued)("get", schoolPath).expect(401);
    const tenant = client(staff.issued, applicant.school.slug, "auth");
    await tenant("get", "/me").expect(200);
    await platform("post", `${schoolPath}/suspend`).send({}).expect(200);
    await tenant("get", "/me").expect(404);
    await request(createApp({ allowDevelopmentTenantHeader: true })).get("/api/v1/tenant/availability")
      .set("x-school-slug", applicant.school.slug).expect(200, { data: { status: "SUSPENDED" } });
    await platform("post", `${schoolPath}/reactivate`).send({}).expect(200);
    await tenant("get", "/me").expect(401);
    const audit = await platform("get", `${schoolPath}/security-events?eventType=school.reactivated`).expect(200);
    expect(audit.body.data).toMatchObject([{ eventType: "school.reactivated", actorUser: { role: "PLATFORM_ADMIN" } }]);
    expect(audit.body.data[0]).not.toHaveProperty("metadata");
  });
});
