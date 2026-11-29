import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { env } from "../../../config/env.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { client, issueSession, publish, schoolFixture } from "./academic-result-workflow.fixture.js";

const policy = "/result-entry/review-policy";
const exam = (score: number) => [{ componentKey: "exam", score }];

async function createLifecycleFixture() {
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
    const offeringPath = `${entry}/offerings/${offering.body.data.id}`;
    const studentId: string = (await api("post", "/students").send({
      admissionNumber: label, firstName: "Fixture", lastName: "Student",
    }).expect(201)).body.data.id;
    const enrollmentId: string = (await api("post", termPath + "/enrollments").send({ studentId, classId }).expect(201)).body.data.id;
    return { classId, enrollmentId, studentId, offeringPath, path: `${offeringPath}/results/${enrollmentId}` };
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
  return { school, admin: api, teacher: subjectTeacher.api, classTeacher: classTeacher.api, outsider: outsider.api,
    outsiderSchool, termId, termPath, entry, first, late, academicSessionId, nextYear };
}

describe.skipIf(process.env.SILICA_DISPOSABLE_TEST_DB !== "1")("academic result lifecycle", () => {
  afterAll(disconnectDatabase);

  it("tracks review policy, targeted late entry, and immutable publication across closed-term corrections", async () => {
    expect(new URL(env.DATABASE_URL).pathname).toBe("/silica_result_entry_test");
    expect(new URL(env.MANAGEMENT_DATABASE_URL).pathname).toBe("/silica_result_entry_test");
    const { school, admin, teacher, classTeacher, outsider, outsiderSchool, termId, termPath,
      entry, first, late, academicSessionId, nextYear } = await createLifecycleFixture();
    const path = first.path;

    expect((await admin("get", policy).expect(200)).body.data.classReviewRequired).toBe(true);
    await teacher("put", policy).send({ classReviewRequired: false }).expect(403);
    await teacher("put", path).send({ revision: 0, scores: exam(65) }).expect(409);
    await admin("put", entry + "/lifecycle").send({ teacherEntryClosesAt: "2020-01-01T00:00:00Z" }).expect(409);
    await admin("put", entry + "/lifecycle").send({ teacherEntryClosesAt: new Date(Date.now() + 60 * 60_000).toISOString() }).expect(200);
    await teacher("put", path).send({ revision: 0, scores: exam(65) }).expect(201);
    await teacher("put", path).send({ revision: 1, scores: [] }).expect(200);
    await teacher("post", path + "/submit").send({ revision: 2 }).expect(409);
    await teacher("put", path).send({ revision: 2, scores: exam(65) }).expect(200);
    await teacher("post", path + "/submit", false).send({ revision: 3 }).expect(403);
    const submitted = await teacher("post", path + "/submit").send({ revision: 3 }).expect(200);
    expect(submitted.body.data).toMatchObject({ status: "SUBMITTED", revision: 4, classReviewRequired: true, classSignedOffAt: null });
    await outsider("post", path + "/approve").send({ revision: 4 }).expect(404);
    await admin("post", path + "/approve").send({ revision: 4 }).expect(409);
    await teacher("post", path + "/sign-off").send({ revision: 4 }).expect(403);
    await classTeacher("post", path + "/sign-off").send({ revision: 4 }).expect(200);
    await admin("post", path + "/approve").send({ revision: 5 }).expect(200);
    expect((await teacher("put", path).send({ revision: 6, scores: exam(65) }).expect(200)).body.data)
      .toMatchObject({ status: "APPROVED", revision: 6 });
    await admin("post", path + "/publish").send({ revision: 6 }).expect(409);
    await admin("post", termPath + "/close").send({}).expect(409);
    await admin("put", policy).send({ classReviewRequired: false }).expect(200);
    expect((await outsider("get", policy).expect(200)).body.data.classReviewRequired).toBe(true);

    const edited = await teacher("put", path).send({ revision: 6, scores: exam(70) }).expect(200);
    expect(edited.body.data).toMatchObject({ status: "SUBMITTED", revision: 7, classReviewRequired: true, classSignedOffAt: null, total: 70 });
    expect((await classTeacher("get", entry + "/queue?status=SUBMITTED&pageSize=1").expect(200)).body.data)
      .toMatchObject([{ id: edited.body.data.id, revision: 7, total: 70 }]);
    await withTenantTransaction(school.id, (db) => db.academicTerm.update({
      where: { id: termId }, data: { teacherEntryClosesAt: new Date(0) },
    }));
    await teacher("put", path).send({ revision: 7, scores: exam(71) }).expect(409);
    await classTeacher("post", path + "/request-correction").send({ revision: 7, reason: "Check entry" }).expect(403);
    const reopened = await admin("post", path + "/request-correction").send({ revision: 7, reason: "Confirm the exam mark" }).expect(200);
    expect(reopened.body.data).toMatchObject({ result: { status: "DRAFT", revision: 8 }, correction: { reason: "Confirm the exam mark" } });
    expect((await teacher("post", path + "/submit").send({ revision: 8 }).expect(200)).body.data.classReviewRequired).toBe(false);
    const unnecessarySignOff = await classTeacher("post", path + "/sign-off").send({ revision: 9 });
    expect(unnecessarySignOff.status, unnecessarySignOff.text).toBe(409);
    await admin("post", path + "/approve").send({ revision: 9 }).expect(200);

    await teacher("put", path).send({ revision: 10, scores: exam(71) }).expect(409);
    await admin("put", late.path).send({ revision: 0, scores: exam(51) }).expect(409);
    await admin("post", late.path + "/request-correction").send({ revision: 0, reason: "Enter late exam" }).expect(200);
    expect((await admin("get", entry + "/queue?kind=corrections").expect(200)).body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ enrollmentId: late.enrollmentId, result: null, correction: expect.objectContaining({ reason: "Enter late exam" }) }),
    ]));
    const classQueue = await classTeacher("get", entry + "/queue?kind=corrections").expect(200);
    expect(classQueue.body.data.map(({ enrollmentId }: { enrollmentId: string }) => enrollmentId)).toEqual([first.enrollmentId]);
    await admin("put", late.path).send({ revision: 0, scores: exam(51) }).expect(201);
    await admin("post", late.path + "/submit").send({ revision: 1 }).expect(200);
    await admin("post", late.path + "/approve").send({ revision: 2 }).expect(200);
    await admin("post", path + "/publish").send({ revision: 10 }).expect(409);
    const next = await admin("post", "/terms").send({
      name: "Second Term", startsOn: `${nextYear}-01-10`, endsOn: `${nextYear}-04-05`, academicSessionId,
    }).expect(201);
    const copies = await Promise.all([
      admin("post", path + "/publish").send({ revision: 10 }),
      admin("post", path + "/publish").send({ revision: 10 }),
    ]);
    expect(copies.map(({ status }) => status).sort()).toEqual([200, 409]);
    await admin("post", late.path + "/publish").send({ revision: 3 }).expect(200);
    expect((await admin("get", entry + "/lifecycle").expect(200)).body.data.resultCorrectionsCloseAt).toBe(`${nextYear}-01-16T23:00:00.000Z`);
    await teacher("put", path).send({ revision: 11, scores: exam(80) }).expect(409);
    await admin("post", path + "/request-correction").send({ revision: 11, reason: "Check the uploaded result" }).expect(200);
    await teacher("put", path).send({ revision: 12, scores: exam(80) }).expect(200);
    expect((await teacher("get", path + "/publications").expect(200)).body.data)
      .toMatchObject([{ version: 1, total: 70, scores: exam(70) }]);

    const moved = await admin("post", `${termPath}/enrollments/${first.enrollmentId}/transfer`).send({ classId: late.classId }).expect(200);
    const movedPath = `${late.offeringPath}/results/${moved.body.data.id}`;
    expect((await admin("get", movedPath).expect(200)).body.data).toMatchObject({ status: "DRAFT", scores: exam(70), officialPublication: null });
    await admin("post", termPath + "/close").send({}).expect(200);
    await admin("post", `/terms/${next.body.data.id}/activate`).send({}).expect(200);
    expect((await admin("get", policy).expect(200)).body.data.classReviewRequired).toBe(false);
    await admin("put", policy).send({ classReviewRequired: true }).expect(200);
    await teacher("post", path + "/submit").send({ revision: 13 }).expect(200);
    await admin("post", path + "/approve").send({ revision: 14 }).expect(409);
    await classTeacher("post", path + "/sign-off").send({ revision: 14 }).expect(200);
    await admin("post", path + "/approve").send({ revision: 15 }).expect(200);
    await admin("post", path + "/publish").send({ revision: 16 }).expect(200);
    const history = await admin("get", path + "/publications").expect(200);
    expect(history.body.data).toMatchObject([{ version: 2, scores: exam(80) }, { version: 1, scores: exam(70) }]);
    await outsider("get", path + "/publications").expect(404);
    expect(await withTenantTransaction(outsiderSchool.id, (db) => db.academicResultPublication.count())).toBe(0);
    await expect(withTenantTransaction(school.id, (db) => db.academicResultPublication.updateMany({ data: { grade: "Other" } }))).rejects.toThrow();

    await admin("post", path + "/request-correction").send({ revision: 17, reason: "Check a second complaint" }).expect(200);
    await withTenantTransaction(school.id, (db) => db.academicTerm.update({
      where: { id: termId }, data: { resultCorrectionsCloseAt: new Date(0) },
    }));
    await teacher("put", path).send({ revision: 18, scores: exam(75) }).expect(409);
    await teacher("post", path + "/submit").send({ revision: 18 }).expect(409);
    await admin("post", late.path + "/request-correction").send({ revision: 4, reason: "Expired case" }).expect(409);
    expect((await admin("get", path).expect(200)).body.data).toMatchObject({ officialPublication: { version: 2 }, correction: { expired: true } });
    expect(await managementDatabase.securityEvent.count({ where: { schoolId: school.id, eventType: "academic.result_published" } })).toBe(3);
  }, 40_000);
});
