import { randomBytes, randomUUID } from "node:crypto";

import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";

import { createApp } from "../../../app.js";
import { env } from "../../../config/env.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { withTenantTransaction, type TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { csrfCookieName } from "../../auth/csrf/csrf.constants.js";
import { csrfTokenService } from "../../auth/csrf/csrf-token.js";
import { sessionCookieName } from "../../auth/sessions/session.constants.js";
import { sessionService } from "../../auth/sessions/session.service.js";
import type { IssuedSession } from "../../auth/sessions/session.types.js";

type Actor = { schoolId: string | null; role: "PLATFORM_ADMIN" | "SCHOOL_ADMIN" | "TEACHER"; email: string };
type Method = "get" | "post" | "put" | "delete";
const assessment = { components: [{ key: "classwork", name: "Classwork", maximum: 40 }, { key: "exam", name: "Exam", maximum: 60 }] };
const grading = { passMark: 50, bands: [{ label: "A", minimum: 70 }, { label: "B", minimum: 50 }, { label: "F", minimum: 0 }] };
const classwork = { componentKey: "classwork", score: 40 };
const exam = { componentKey: "exam", score: 35 };

async function issueSession({ schoolId, role, email }: Actor, recoveryCode = false) {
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

function client(issued: IssuedSession, slug?: string) {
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

function schoolFixture() {
  return managementDatabase.school.create({ data: {
    name: "Result Entry Test School", slug: `results-${randomUUID()}`, status: "ACTIVE", timezone: "Africa/Lagos",
  } });
}

async function publish(admin: ReturnType<typeof client>, kind: "assessment" | "grading", input: object) {
  const created = await admin("post", `/${kind}-schemes`).send(input).expect(201);
  const id: string = created.body.data.id;
  await admin("post", `/${kind}-schemes/${id}/publish`).send({}).expect(200);
  return id;
}

// This workflow commits fixtures through both restricted database roles. Run it on a disposable database.
describe.skipIf(process.env.SILICA_DISPOSABLE_TEST_DB !== "1")("paid academic result workflow", () => {
  afterAll(disconnectDatabase);

  it("records credits, enforces result permissions and immutability, and carries compatible transfer scores", async () => {
    expect(new URL(env.DATABASE_URL).pathname).toBe("/silica_result_entry_test");
    expect(new URL(env.MANAGEMENT_DATABASE_URL).pathname).toBe("/silica_result_entry_test");
    const school = await schoolFixture();
    const external = await schoolFixture();
    const adminAccount = await issueSession({ schoolId: school.id, role: "SCHOOL_ADMIN", email: "admin@example.test" });
    const teacherAccount = await issueSession({ schoolId: school.id, role: "TEACHER", email: "teacher@example.test" });
    const classTeacherAccount = await issueSession({ schoolId: school.id, role: "TEACHER", email: "class@example.test" });
    const outsider = await issueSession({ schoolId: external.id, role: "SCHOOL_ADMIN", email: "admin@example.test" });
    const platformAccount = await issueSession({ schoolId: null, role: "PLATFORM_ADMIN", email: `${school.slug}@example.test` }, true);
    const admin = client(adminAccount.issued, school.slug);
    const teacher = client(teacherAccount.issued, school.slug);
    const classTeacher = client(classTeacherAccount.issued, school.slug);
    const outside = client(outsider.issued, external.slug);
    const platform = client(platformAccount.issued);
    const session = await admin("post", "/sessions").send({ name: "2026/2027", startsOn: "2026-09-01", endsOn: "2027-07-30" }).expect(201);
    const term = await admin("post", "/terms").send({
      name: "First Term", startsOn: "2026-09-01", endsOn: "2026-12-15", academicSessionId: session.body.data.id,
    }).expect(201);
    const termId: string = term.body.data.id;
    const termPath = `/terms/${termId}`;
    const classA = (await admin("post", "/classes").send({ name: "JSS 1A" }).expect(201)).body.data.id;
    const classB = (await admin("post", "/classes").send({ name: "JSS 1B" }).expect(201)).body.data.id;
    const subject = (await admin("post", "/subjects").send({ name: "English" }).expect(201)).body.data.id;
    const staff = (await admin("post", "/staff").send({ userId: teacherAccount.userId, displayName: "Subject teacher" }).expect(201)).body.data.id;
    const classStaff = (await admin("post", "/staff").send({ userId: classTeacherAccount.userId, displayName: "Class teacher" }).expect(201)).body.data.id;
    await admin("post", `${termPath}/class-teachers`).send({ classId: classA, staffId: classStaff }).expect(201);
    const firstOffering = (await admin("post", `${termPath}/subject-offerings`).send({
      classId: classA, subjectId: subject, staffId: staff,
    }).expect(201)).body.data.id;
    const secondOffering = (await admin("post", `${termPath}/subject-offerings`).send({
      classId: classB, subjectId: subject, staffId: staff,
    }).expect(201)).body.data.id;
    const firstAssessment = await publish(admin, "assessment", { ...assessment, name: "Standard assessment" });
    const firstGrading = await publish(admin, "grading", { ...grading, name: "Standard grading" });
    const configPath = `${termPath}/grading-configuration`;
    await admin("put", configPath).send({ assessmentSchemeId: firstAssessment, gradingSchemeId: firstGrading }).expect(200);

    async function enrollStudent(admissionNumber: string) {
      const profile = (await admin("post", "/students").send({ admissionNumber, firstName: "Test", lastName: "Student" }).expect(201)).body.data;
      expect(profile.userId).toBeNull();
      const enrollment = (await admin("post", `${termPath}/enrollments`).send({ classId: classA, studentId: profile.id }).expect(201)).body.data;
      return { studentId: profile.id, enrollmentId: enrollment.id };
    }
    const first = await enrollStudent("ST-001");
    const second = await enrollStudent("ST-002");
    const firstCredit = `${termPath}/credits/students/${first.studentId}`;
    const secondCredit = `${termPath}/credits/students/${second.studentId}`;
    const offerPath = `/result-entry${termPath}/offerings`;
    const resultPath = `${offerPath}/${firstOffering}/results/${first.enrollmentId}`;
    const grantPath = `/schools/${school.id}${termPath}/credit-grants`;
    const paymentReference = `fixture-${randomUUID()}`;
    const firstScores = { revision: 0, scores: [{ ...classwork, score: 0 }] };

    await admin("put", firstCredit).send({}).expect(409);
    await client(platformAccount.alternate!)("post", grantPath).send({ paymentReference, quantity: 1 }).expect(403);
    await platform("post", grantPath, false).send({ paymentReference, quantity: 1 }).expect(403);
    await platform("post", `/schools/${external.id}${termPath}/credit-grants`).send({ paymentReference, quantity: 1 }).expect(404);
    const [repeated, grant] = (await Promise.all([
      platform("post", grantPath).send({ paymentReference, quantity: 1 }),
      platform("post", grantPath).send({ paymentReference, quantity: 1 }),
    ])).sort((a, b) => a.status - b.status);
    expect(repeated?.status).toBe(200);
    expect(grant?.status).toBe(201);
    if (!repeated || !grant) throw new Error("Both credit requests must return a result.");
    expect(repeated.body.data.id).toBe(grant.body.data.id);
    await platform("post", grantPath).send({ paymentReference, quantity: 2 }).expect(409);

    const activations = await Promise.all([admin("put", firstCredit).send({}), admin("put", secondCredit).send({})]);
    expect(activations.map(({ status }) => status).sort()).toEqual([200, 409]);
    await admin("delete", activations[0]?.status === 200 ? firstCredit : secondCredit).expect(204);
    await admin("put", firstCredit).send({}).expect(200);
    await teacher("put", resultPath).send(firstScores).expect(409);
    await admin("post", `${termPath}/activate`).send({}).expect(200);

    expect((await classTeacher("get", offerPath).expect(200)).body.data.map(({ id }: { id: string }) => id)).toEqual([firstOffering]);
    await classTeacher("get", `${offerPath}/${firstOffering}/roster`).expect(200);
    await classTeacher("get", `${offerPath}/${secondOffering}/roster`).expect(403);
    await classTeacher("put", resultPath).send(firstScores).expect(403);
    await admin("put", resultPath).send(firstScores).expect(403);
    await outside("get", resultPath).expect(404);
    await outside("put", resultPath).send(firstScores).expect(404);
    await teacher("put", resultPath, false).send(firstScores).expect(403);
    const unpaid = await teacher("put", `${offerPath}/${firstOffering}/results/${second.enrollmentId}`).send(firstScores).expect(409);
    expect(unpaid.body.error.code).toBe("ACADEMIC_CREDIT_REQUIRED");
    await teacher("put", resultPath).send({ revision: 0, scores: [] }).expect(400);
    await teacher("put", resultPath).send({ revision: 0, scores: [{ ...classwork, score: 40.01 }] }).expect(400);
    await teacher("put", resultPath).send({ ...firstScores, grade: "A" }).expect(400);
    const before = await admin("get", `${termPath}/credits`).expect(200);
    expect(before.body.data).toEqual({ purchased: 1, activated: 1, used: 0, available: 0 });
    const partial = await teacher("put", resultPath).send(firstScores).expect(201);
    expect(partial.body.data).toMatchObject({ scores: firstScores.scores, status: "DRAFT", calculationStatus: "INCOMPLETE",
      revision: 1, total: null, grade: null, passed: null });
    await admin("delete", firstCredit).expect(409);
    const stale = await teacher("put", resultPath).send(firstScores).expect(409);
    expect(stale.body.error.code).toBe("RESULT_REVISION_CONFLICT");

    const newAssessment = await publish(admin, "assessment", { name: "Revised assessment", components: [
      assessment.components[0], { key: "exam", name: "Exam", maximum: 50 }, { key: "oral", name: "Oral exam", maximum: 10 },
    ] });
    const newGrading = await publish(admin, "grading", { ...grading, name: "Revised grading", passMark: 80, bands: [
      { label: "Excellent", minimum: 80 }, { label: "Developing", minimum: 0 },
    ] });
    await admin("put", configPath).send({ assessmentSchemeId: newAssessment, gradingSchemeId: newGrading }).expect(200);
    const rules = await teacher("get", `${offerPath}/${firstOffering}/rules`).expect(200);
    expect(rules.body.data).toMatchObject({ assessment: { id: firstAssessment }, grading: { id: firstGrading } });
    const competingWrites = await Promise.all([
      teacher("put", resultPath).send({ revision: 1, scores: [classwork, exam] }),
      teacher("put", resultPath).send({ revision: 1, scores: [classwork, exam] }),
    ]);
    expect(competingWrites.map(({ status }) => status).sort()).toEqual([200, 409]);
    const updated = competingWrites.find(({ status }) => status === 200)!;
    expect(updated.body.data).toMatchObject({ calculationStatus: "COMPLETE", revision: 2, total: 75, grade: "A", passed: true });
    await classTeacher("get", resultPath).expect(200);
    const roster = await teacher("get", `${offerPath}/${firstOffering}/roster`).expect(200);
    expect(roster.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ enrollmentId: first.enrollmentId, creditCovered: true,
        result: expect.objectContaining({ id: updated.body.data.id }) }),
      expect.objectContaining({ enrollmentId: second.enrollmentId, creditCovered: false, result: null }),
    ]));

    const transfer = await admin("post", `${termPath}/enrollments/${first.enrollmentId}/transfer`).send({ classId: classB }).expect(200);
    expect(transfer.body.data.resultTransfer).toMatchObject([{ subjectId: subject, sourceResultId: updated.body.data.id,
      copiedComponents: ["classwork"], historyComponents: ["exam"], destinationResultId: expect.any(String) }]);
    await teacher("put", resultPath).send({ revision: 2, scores: [classwork] }).expect(409);
    expect((await teacher("get", resultPath).expect(200)).body.data.scores).toEqual([classwork, exam]);
    const movedPath = `${offerPath}/${secondOffering}/results/${transfer.body.data.id}`;
    expect((await teacher("get", movedPath).expect(200)).body.data).toMatchObject({
      scores: [classwork], revision: 1, calculationStatus: "INCOMPLETE", total: null,
    });
    const moved = await teacher("put", movedPath).send({
      revision: 1, scores: [classwork, { ...exam, score: 30 }, { componentKey: "oral", score: 5 }],
    }).expect(200);
    expect(moved.body.data).toMatchObject({ total: 75, grade: "Developing", passed: false });
    const cleared = await teacher("put", movedPath).send({ revision: 2, scores: [] }).expect(200);
    expect(cleared.body.data).toMatchObject({ revision: 3, calculationStatus: "INCOMPLETE", total: null });
    await admin("delete", firstCredit).expect(409);
    expect((await admin("get", `${termPath}/credits`).expect(200)).body.data).toEqual({ purchased: 1, activated: 1, used: 1, available: 0 });
    await admin("post", `${termPath}/close`).send({}).expect(200);
    await teacher("put", movedPath).send({ revision: 3, scores: [classwork] }).expect(409);
    await admin("get", movedPath).expect(200);

    const audit = await managementDatabase.securityEvent.findMany({
      where: { schoolId: school.id, eventType: { startsWith: "academic." } }, select: { eventType: true, metadata: true },
    });
    expect(audit.filter(({ eventType }) => eventType === "academic.credit_granted")).toHaveLength(1);
    expect(audit.filter(({ eventType }) => eventType === "academic.result_saved")).toHaveLength(4);
    expect(audit.filter(({ eventType }) => eventType === "academic.result_transferred")).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toMatch(/"(?:score|scores|total|grade|paymentReference)"/u);
  }, 30_000);
});
