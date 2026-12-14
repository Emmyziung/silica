import { afterAll, describe, expect, it } from "vitest";

import { env } from "../../../config/env.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { createLifecycleFixture, reportPath, reviewReport } from "./academic-result-workflow.fixture.js";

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
    const report = reportPath(entry, first);
    expect((await teacher("get", "/result-entry/terms").expect(200)).body.data).toMatchObject([{ id: termId, status: "ACTIVE" }]);
    expect((await outsider("get", "/result-entry/terms").expect(200)).body.data).toEqual([]);
    await outsider("get", path + "/workspace").expect(404);

    expect((await admin("get", policy).expect(200)).body.data.classReviewRequired).toBe(true);
    await teacher("put", policy).send({ classReviewRequired: false }).expect(403);
    await teacher("put", path).send({ revision: 0, scores: exam(65) }).expect(409);
    await admin("put", entry + "/lifecycle").send({ teacherEntryClosesAt: "2020-01-01T00:00:00Z" }).expect(409);
    await admin("put", entry + "/lifecycle").send({ teacherEntryClosesAt: new Date(Date.now() + 60 * 60_000).toISOString() }).expect(200);
    await teacher("get", late.offeringPath + "/late-entry-candidates").expect(403);
    await outsider("get", late.offeringPath + "/late-entry-candidates").expect(404);
    expect((await admin("get", late.offeringPath + "/late-entry-candidates").expect(200)).body.meta.total).toBe(0);
    await teacher("put", path).send({ revision: 0, scores: exam(65) }).expect(201);
    expect((await admin("get", path + "/workspace").expect(200)).body.data).toMatchObject({
      result: null, officialPublication: null, actions: { canRequestCorrection: false, correctionRevision: null },
    });
    expect((await teacher("get", path + "/workspace").expect(200)).body.data).toMatchObject({
      result: { scores: exam(65) }, actions: { canEdit: true, canSubmit: true },
    });
    await teacher("put", path).send({ revision: 1, scores: [] }).expect(200);
    await teacher("post", path + "/submit").send({ revision: 2 }).expect(409);
    await teacher("put", path).send({ revision: 2, scores: exam(65) }).expect(200);
    await teacher("post", path + "/submit", false).send({ revision: 3 }).expect(403);
    const submitted = await teacher("post", path + "/submit").send({ revision: 3 }).expect(200);
    expect(submitted.body.data).toMatchObject({ status: "SUBMITTED", revision: 4, classReviewRequired: true, classSignedOffAt: null });
    await outsider("get", report).expect(404);
    await admin("get", report).expect(404);
    await admin("post", path + "/approve").send({ revision: 4 }).expect(404);
    await teacher("get", report).expect(403);
    expect((await teacher("get", entry + "/queue?kind=reports").expect(200)).body.meta.total).toBe(0);
    expect((await classTeacher("get", entry + "/queue?kind=reports&reportStatus=READY_TO_SEND").expect(200)).body.data)
      .toMatchObject([{ enrollmentId: first.enrollmentId, classroom: { id: first.classId }, canSend: true }]);
    await reviewReport(classTeacher, report, "send");
    expect((await admin("get", entry + "/queue?kind=reports&reportStatus=AWAITING_ADMIN&pageSize=1").expect(200)).body)
      .toMatchObject({ data: [{ enrollmentId: first.enrollmentId, canApprove: true }], meta: { total: 1 } });
    await reviewReport(admin, report, "approve");
    expect((await teacher("put", path).send({ revision: 5, scores: exam(65) }).expect(200)).body.data)
      .toMatchObject({ status: "APPROVED", revision: 5 });
    await admin("post", path + "/publish").send({ revision: 5 }).expect(409);
    const blockedClose = await admin("post", termPath + "/close").send({}).expect(409);
    expect(blockedClose.body.error.code).toBe("ACADEMIC_TERM_CLOSE_BLOCKED");
    const closeBlockers = await admin("get", termPath + "/close-blockers").expect(200);
    expect(closeBlockers.body).toMatchObject({
      data: [{ enrollmentId: first.enrollmentId, reportVisible: true, subjects: [{ offeringId: first.offeringId, nextAction: "PUBLISH" }] }],
      meta: { total: 1 },
    });
    expect(closeBlockers.body.data[0].subjects[0]).not.toHaveProperty("scores");
    await teacher("get", termPath + "/close-blockers").expect(403);
    await outsider("get", termPath + "/close-blockers").expect(404);
    await admin("put", policy).send({ classReviewRequired: false }).expect(200);
    expect((await outsider("get", policy).expect(200)).body.data.classReviewRequired).toBe(true);

    const edited = await teacher("put", path).send({ revision: 5, scores: exam(70) }).expect(200);
    expect(edited.body.data).toMatchObject({ status: "SUBMITTED", revision: 6, classReviewRequired: true, classSignedOffAt: null, total: 70 });
    await admin("get", report).expect(404);
    expect((await classTeacher("get", entry + "/queue?status=SUBMITTED&pageSize=1").expect(200)).body.data)
      .toMatchObject([{ id: edited.body.data.id, revision: 6, total: 70 }]);
    await withTenantTransaction(school.id, (db) => db.academicTerm.update({
      where: { id: termId }, data: { teacherEntryClosesAt: new Date(0) },
    }));
    await teacher("put", path).send({ revision: 6, scores: exam(71) }).expect(409);
    await classTeacher("post", path + "/request-correction").send({ revision: 6, reason: "Check entry" }).expect(403);
    await reviewReport(classTeacher, report, "send");
    const version = (await admin("get", report).expect(200)).body.data.version;
    await admin("post", report + "/reject").send({ version, reason: "Confirm the exam mark", offeringIds: [first.offeringId] }).expect(200);
    expect((await admin("get", termPath + "/close-blockers").expect(200)).body.data).toMatchObject([
      { enrollmentId: first.enrollmentId, subjects: [{ nextAction: "RETURNED" }] },
    ]);
    expect((await teacher("get", path).expect(200)).body.data).toMatchObject({ status: "DRAFT", revision: 7, correction: { reason: "Confirm the exam mark" } });
    expect((await teacher("post", path + "/submit").send({ revision: 7 }).expect(200)).body.data.classReviewRequired).toBe(false);
    const unnecessarySignOff = await classTeacher("post", report + "/send")
      .send({ version: (await classTeacher("get", report).expect(200)).body.data.version });
    expect(unnecessarySignOff.status, unnecessarySignOff.text).toBe(409);
    await reviewReport(admin, report, "approve");

    await teacher("put", path).send({ revision: 9, scores: exam(71) }).expect(409);
    await admin("put", late.path).send({ revision: 0, scores: exam(51) }).expect(409);
    expect((await admin("get", late.offeringPath + "/late-entry-candidates").expect(200)).body.data)
      .toMatchObject([{ enrollmentId: late.enrollmentId, hasDraft: false, creditCovered: true }]);
    expect((await admin("get", late.path + "/workspace").expect(200)).body.data)
      .toMatchObject({ result: null, actions: { canRequestCorrection: true, correctionRevision: 0 } });
    await admin("post", late.path + "/request-correction").send({ revision: 0, reason: "Enter late exam" }).expect(200);
    expect((await admin("get", late.offeringPath + "/late-entry-candidates").expect(200)).body.meta.total).toBe(0);
    expect((await admin("get", entry + "/queue?kind=corrections").expect(200)).body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ enrollmentId: late.enrollmentId, result: null, correction: expect.objectContaining({ reason: "Enter late exam" }) }),
    ]));
    const classQueue = await classTeacher("get", entry + "/queue?kind=corrections").expect(200);
    expect(classQueue.body.data.map(({ enrollmentId }: { enrollmentId: string }) => enrollmentId)).toEqual([first.enrollmentId]);
    const cases = await admin("get", entry + "/queue?kind=corrections&correctionState=OPEN&pageSize=1&page=2").expect(200);
    expect(cases.body.meta.total).toBe(2);
    expect(cases.body.data).toHaveLength(1);
    expect((await admin("get", entry + `/queue?kind=corrections&classId=${late.classId}&correctionState=OPEN`).expect(200)).body)
      .toMatchObject({ data: [{ enrollmentId: late.enrollmentId, result: null, correction: { state: "OPEN" } }], meta: { total: 1 } });
    await admin("put", late.path).send({ revision: 0, scores: exam(51) }).expect(201);
    await admin("post", late.path + "/submit").send({ revision: 1 }).expect(200);
    await reviewReport(admin, reportPath(entry, late), "approve");
    await admin("post", path + "/publish").send({ revision: 9 }).expect(409);
    expect((await admin("get", path + "/workspace").expect(200)).body.data.actions)
      .toMatchObject({ needsNextTerm: true, publicationBlocker: "Schedule the next academic term before publishing results." });
    const next = await admin("post", "/terms").send({
      name: "Second Term", startsOn: `${nextYear}-01-10`, endsOn: `${nextYear}-04-05`, academicSessionId,
    }).expect(201);
    const copies = await Promise.all([
      admin("post", path + "/publish").send({ revision: 9 }),
      admin("post", path + "/publish").send({ revision: 9 }),
    ]);
    expect(copies.map(({ status }) => status).sort()).toEqual([200, 409]);
    await admin("post", late.path + "/publish").send({ revision: 3 }).expect(200);
    expect((await admin("get", entry + "/lifecycle").expect(200)).body.data.resultCorrectionsCloseAt).toBe(`${nextYear}-01-16T23:00:00.000Z`);
    await teacher("put", path).send({ revision: 10, scores: exam(80) }).expect(409);
    await admin("post", path + "/request-correction").send({ revision: 10, reason: "Check the uploaded result" }).expect(200);
    await teacher("put", path).send({ revision: 11, scores: exam(80) }).expect(200);
    expect((await teacher("get", path + "/publications").expect(200)).body.data)
      .toMatchObject([{ version: 1, total: 70, scores: exam(70) }]);

    const moved = await admin("post", `${termPath}/enrollments/${first.enrollmentId}/transfer`).send({ classId: late.classId }).expect(200);
    const movedPath = `${late.offeringPath}/results/${moved.body.data.id}`;
    await admin("get", movedPath).expect(404);
    expect(await withTenantTransaction(school.id, (db) => db.academicResult.findFirst({
      where: { enrollmentId: moved.body.data.id, offeringId: late.offeringId },
    }))).toMatchObject({ status: "DRAFT", scores: exam(70) });
    expect((await admin("get", termPath + "/close-blockers").expect(200)).body.meta.total).toBe(0);
    await admin("post", termPath + "/close").send({}).expect(200);
    await admin("post", `/terms/${next.body.data.id}/activate`).send({}).expect(200);
    expect((await teacher("get", "/result-entry/terms").expect(200)).body.data).toMatchObject([{ id: termId, status: "CLOSED" }]);
    expect((await admin("get", path + "/workspace").expect(200)).body.data)
      .toMatchObject({ result: null, officialPublication: { version: 1 }, enrollmentEnded: true, correction: { expired: false } });
    expect((await admin("get", policy).expect(200)).body.data.classReviewRequired).toBe(false);
    await admin("put", policy).send({ classReviewRequired: true }).expect(200);
    await teacher("post", path + "/submit").send({ revision: 12 }).expect(200);
    await admin("get", report).expect(404);
    await reviewReport(classTeacher, report, "send");
    await reviewReport(admin, report, "approve");
    await admin("post", path + "/publish").send({ revision: 14 }).expect(200);
    const history = await admin("get", path + "/publications").expect(200);
    expect(history.body.data).toMatchObject([{ version: 2, scores: exam(80) }, { version: 1, scores: exam(70) }]);
    expect((await teacher("get", path + "/publications/1").expect(200)).body.data).toMatchObject({ version: 1, scores: exam(70), total: 70 });
    expect((await admin("get", path + "/publications/2").expect(200)).body.data).toMatchObject({ version: 2, scores: exam(80), total: 80 });
    await admin("get", path + "/publications/3").expect(404);
    await admin("get", path + "/publications/0").expect(400);
    await teacher("get", late.path + "/publications/1").expect(403);
    await outsider("get", path + "/publications/1").expect(404);
    await outsider("get", path + "/publications").expect(404);
    expect(await withTenantTransaction(outsiderSchool.id, (db) => db.academicResultPublication.count())).toBe(0);
    await expect(withTenantTransaction(school.id, (db) => db.academicResultPublication.updateMany({ data: { grade: "Other" } }))).rejects.toThrow();

    await admin("post", path + "/request-correction").send({ revision: 15, reason: "Check a second complaint" }).expect(200);
    await withTenantTransaction(school.id, (db) => db.academicTerm.update({
      where: { id: termId }, data: { resultCorrectionsCloseAt: new Date(0) },
    }));
    await teacher("put", path).send({ revision: 16, scores: exam(75) }).expect(409);
    await teacher("post", path + "/submit").send({ revision: 16 }).expect(409);
    await admin("post", late.path + "/request-correction").send({ revision: 4, reason: "Expired case" }).expect(409);
    await admin("get", path).expect(404);
    expect((await admin("get", entry + "/queue?kind=corrections&correctionState=EXPIRED").expect(200)).body.data).toMatchObject([
      { enrollmentId: first.enrollmentId, result: null, officialPublication: { version: 2 }, correction: { state: "EXPIRED", expired: true } },
    ]);
    expect((await teacher("get", path).expect(200)).body.data).toMatchObject({ officialPublication: { version: 2 }, correction: { expired: true } });
    expect(await managementDatabase.securityEvent.count({ where: { schoolId: school.id, eventType: "academic.result_published" } })).toBe(3);
  }, 40_000);
});
