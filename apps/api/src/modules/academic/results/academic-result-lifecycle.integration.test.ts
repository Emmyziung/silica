import { afterAll, describe, expect, it } from "vitest";

import { env } from "../../../config/env.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { createLifecycleFixture } from "./academic-result-workflow.fixture.js";

const policy = "/result-entry/review-policy";
const exam = (score: number) => [{ componentKey: "exam", score }];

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
