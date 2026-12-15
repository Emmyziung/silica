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

type Actor = { schoolId: string | null; role: "PLATFORM_ADMIN" | "SCHOOL_ADMIN" | "TEACHER" | "GUARDIAN" | "STUDENT"; email: string };
type Method = "get" | "post" | "put" | "patch" | "delete";
export async function issueSession({ schoolId, role, email }: Actor, recoveryCode = false) {
  const now = new Date();
  const seed = async (db: TenantTransaction) => {
    const user = await db.user.create({ data: { schoolId, role, email, normalizedEmail: email, status: "ACTIVE",
      emailVerifiedAt: now, passwordHash: "synthetic-result-entry-fixture",
      ...(role === "STUDENT" ? { username: email.split("@")[0]!, normalizedUsername: email.split("@")[0]! } : {}) } });
    const requiredPasskeys = role === "PLATFORM_ADMIN" ? 2 : role === "SCHOOL_ADMIN" ? 1 : 0;
    for (let index = 1; index <= requiredPasskeys; index++) {
      await db.passkeyCredential.create({ data: { schoolId, userId: user.id, name: `Fixture passkey ${index}`,
        publicKey: randomBytes(32), credentialId: randomBytes(32) } });
    }
    const authentication = {
      schoolId, userId: user.id, role, passwordAuthenticatedAt: now,
      mfaAuthenticatedAt: requiredPasskeys ? now : null,
    };
    const issued = await sessionService.issue({ ...authentication,
      mfaMethod: requiredPasskeys ? "PASSKEY" : null }, db);
    const alternate = recoveryCode
      ? await sessionService.issue({ ...authentication, mfaMethod: "RECOVERY_CODE" }, db) : null;
    return { userId: user.id, issued, alternate };
  };
  return schoolId ? withTenantTransaction(schoolId, seed) : managementDatabase.$transaction(seed);
}

export function client(issued: IssuedSession, slug?: string, prefix = slug ? "academic" : "platform",
  options?: Parameters<typeof createApp>[0]) {
  const api = request(createApp({ allowDevelopmentTenantHeader: true, ...options }));
  const origin = slug ? env.TENANT_APP_ORIGIN_TEMPLATE.replace("{schoolSlug}", slug) : env.PLATFORM_APP_ORIGIN;
  const csrf = csrfTokenService.issue({ audience: origin, sessionId: issued.context.sessionId });
  return (method: Method, path: string, withCsrf = true) => {
    const operation = api[method](`/api/v1/${prefix}${path}`)
      .set("host", new URL(origin).host)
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

export function reportPath(entry: string, { classId, enrollmentId }: { classId: string; enrollmentId: string }) {
  return `${entry}/classes/${classId}/reports/${enrollmentId}`;
}

export async function reviewReport(api: ReturnType<typeof client>, path: string, action: "send" | "approve") {
  const { body } = await api("get", path).expect(200);
  return api("post", path + "/" + action).send({ version: body.data.version }).expect(200);
}

export async function createLifecycleFixture() {
  const school = await schoolFixture();
  const outsiderSchool = await schoolFixture();
  async function member(role: "SCHOOL_ADMIN" | "TEACHER", email: string, tenant = school) {
    const { userId, issued } = await issueSession({ schoolId: tenant.id, role, email: `${email}@example.test` });
    return { userId, api: client(issued, tenant.slug) };
  }
  const admin = await member("SCHOOL_ADMIN", "admin");
  const subjectTeacher = await member("TEACHER", "subject");
  const classTeacher = await member("TEACHER", "class");
  const outsider = await member("SCHOOL_ADMIN", "admin", outsiderSchool);
  const platform = client((await issueSession({ schoolId: null, role: "PLATFORM_ADMIN", email: `${school.slug}@example.test` })).issued);
  const api = admin.api;
  const year = new Date().getUTCFullYear();
  const nextYear = year + 1;
  const session = await api("post", "/sessions").send({
    name: "Lifecycle session", startsOn: `${year}-09-01`, endsOn: `${nextYear}-07-30`,
  }).expect(201);
  const academicSessionId: string = session.body.data.id;
  const term = await api("post", "/terms").send({
    name: "First Term", startsOn: `${year}-09-01`, endsOn: `${year}-12-15`, academicSessionId,
  }).expect(201);
  const termId: string = term.body.data.id;
  const termPath = `/terms/${termId}`;
  const entry = "/result-entry" + termPath;
  const subjectId: string = (await api("post", "/subjects").send({ name: "English" }).expect(201)).body.data.id;
  const classStaffId: string = (await api("post", "/staff").send({
    userId: classTeacher.userId, displayName: "Class Teacher",
  }).expect(201)).body.data.id;

  async function placement(label: string, teacherId: string) {
    const classId: string = (await api("post", "/classes").send({ name: label }).expect(201)).body.data.id;
    const staffId: string = (await api("post", "/staff").send({ userId: teacherId, displayName: label }).expect(201)).body.data.id;
    const offering = await api("post", termPath + "/subject-offerings").send({ classId, staffId, subjectId }).expect(201);
    const offeringId: string = offering.body.data.id;
    const offeringPath = `${entry}/offerings/${offeringId}`;
    const studentId: string = (await api("post", "/students").send({
      admissionNumber: label, firstName: "Fixture", lastName: "Student",
    }).expect(201)).body.data.id;
    const enrollmentId: string = (await api("post", termPath + "/enrollments").send({ studentId, classId }).expect(201)).body.data.id;
    return { classId, enrollmentId, studentId, staffId, subjectId, offeringId, offeringPath, path: `${offeringPath}/results/${enrollmentId}` };
  }

  const first = await placement("JSS 1A", subjectTeacher.userId);
  const late = await placement("JSS 1B", admin.userId);
  await api("post", termPath + "/class-teachers").send({ classId: first.classId, staffId: classStaffId }).expect(201);
  const assessmentSchemeId = await publish(api, "assessment", { name: "Exam", components: [{ key: "exam", name: "Exam", maximum: 100 }] });
  const gradingSchemeId = await publish(api, "grading", { name: "Pass marks", passMark: 50,
    bands: [{ label: "Pass", minimum: 50 }, { label: "Fail", minimum: 0 }] });
  await api("put", termPath + "/grading-configuration").send({ assessmentSchemeId, gradingSchemeId }).expect(200);
  await platform("post", `/schools/${school.id}${termPath}/credit-grants`).send({ paymentReference: randomUUID(), quantity: 2 }).expect(201);
  for (const { studentId } of [first, late]) await api("put", `${termPath}/credits/students/${studentId}`).send({}).expect(200);
  await api("post", termPath + "/activate").send({}).expect(200);
  return { school, admin: api, teacher: subjectTeacher.api, classTeacher: classTeacher.api, outsider: outsider.api, platform,
    outsiderSchool, termId, termPath, entry, first, late, academicSessionId, nextYear,
    adminUserId: admin.userId, teacherUserId: subjectTeacher.userId };
}
