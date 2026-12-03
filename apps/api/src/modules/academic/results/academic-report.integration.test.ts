import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { createLifecycleFixture, reportPath, reviewReport } from "./academic-result-workflow.fixture.js";

const marks = (score: number) => [{ componentKey: "exam", score }];

describe.skipIf(process.env.SILICA_DISPOSABLE_TEST_DB !== "1")("whole-student report review", () => {
  afterAll(disconnectDatabase);

  it("shows incremental submissions, reviews whole reports and keeps bulk approval consistent", async () => {
    const { school, outsiderSchool, admin, teacher, classTeacher, outsider, platform, first, late,
      termId, termPath, entry, academicSessionId, nextYear } = await createLifecycleFixture();
    const { classId } = first;
    const reports = `${entry}/classes/${classId}/reports`;
    const report = reportPath(entry, first);
    await admin("put", entry + "/lifecycle").send({ teacherEntryClosesAt: new Date(Date.now() + 3_600_000).toISOString() }).expect(200);
    const math = (await admin("post", "/subjects").send({ name: "Mathematics" }).expect(201)).body.data.id as string;
    const music = (await admin("post", "/subjects").send({ name: "Music" }).expect(201)).body.data.id as string;
    const offerings = (await admin("put", `${termPath}/classes/${classId}/subjects`).send({
      subjects: [{ subjectId: first.subjectId, optional: false }, { subjectId: math, optional: false }, { subjectId: music, optional: true }],
    }).expect(200)).body.data as { id: string; subjectId: string }[];
    await admin("put", termPath + "/teacher-subjects").send({
      staffId: first.staffId, classes: [{ classId, subjectIds: [math, music] }],
    }).expect(200);
    const mathPath = `${entry}/offerings/${offerings.find(({ subjectId }) => subjectId === math)!.id}`;
    const musicPath = `${entry}/offerings/${offerings.find(({ subjectId }) => subjectId === music)!.id}`;

    await platform("post", `/schools/${school.id}${termPath}/credit-grants`).send({ paymentReference: randomUUID(), quantity: 2 }).expect(201);
    async function enroll(name: string) {
      const studentId = (await admin("post", "/students").send({
        admissionNumber: name, firstName: name, lastName: "Student",
      }).expect(201)).body.data.id as string;
      const id = (await admin("post", termPath + "/enrollments").send({ classId, studentId }).expect(201)).body.data.id as string;
      await admin("put", `${termPath}/credits/students/${studentId}`).send({}).expect(200);
      return id;
    }
    const second = await enroll("Second");
    const third = await enroll("Third");
    const result = (offeringPath: string, id: string) => `${offeringPath}/results/${id}`;
    async function submit(path: string, score: number) {
      await teacher("put", path).send({ revision: 0, scores: marks(score) }).expect(201);
      await teacher("post", path + "/submit").send({ revision: 1 }).expect(200);
    }
    for (const id of [first.enrollmentId, second]) {
      await teacher("put", `${musicPath}/roster/${id}/participation`).send({ included: false }).expect(200);
    }

    await submit(first.path, 76.25);
    const partial = (await classTeacher("get", report).expect(200)).body.data;
    expect(partial).toMatchObject({ status: "COLLECTING", canSend: false, percent: null,
      subjects: [{ name: "English", submitted: true, mark: 76.25 }, { name: "Mathematics", submitted: false, mark: null }] });
    await classTeacher("post", report + "/send").send({ version: partial.version }).expect(409);
    expect((await admin("get", reports).expect(200)).body.data.reports).toEqual([]);
    await admin("get", report).expect(404);
    await admin("get", first.path).expect(404);
    expect((await admin("get", entry + "/queue").expect(200)).body.data).toEqual([]);
    expect((await admin("get", first.offeringPath + "/roster").expect(200)).body.data).toEqual([]);
    await outsider("get", reports).expect(404);
    await teacher("get", report).expect(403);

    await submit(result(mathPath, first.enrollmentId), 83.75);
    await submit(result(first.offeringPath, second), 80);
    await submit(result(mathPath, second), 80);
    await submit(result(first.offeringPath, third), 60);
    await submit(result(mathPath, third), 60);
    const classQueue = (await classTeacher("get", reports).expect(200)).body.data.reports;
    expect(classQueue).toEqual(expect.arrayContaining([
      expect.objectContaining({ enrollmentId: first.enrollmentId, percent: 80, position: 1, canSend: true }),
      expect.objectContaining({ enrollmentId: second, percent: 80, position: 1, canSend: true }),
      expect.objectContaining({ enrollmentId: third, percent: null, status: "COLLECTING" }),
    ]));

    const sendVersion = (await classTeacher("get", report).expect(200)).body.data.version;
    await classTeacher("post", report + "/send", false).send({ version: sendVersion }).expect(403);
    await reviewReport(classTeacher, report, "send");
    await reviewReport(classTeacher, `${reports}/${second}`, "send");
    const secondVersion = (await admin("get", `${reports}/${second}`).expect(200)).body.data.version;
    await teacher("put", result(mathPath, second)).send({ revision: 2, scores: marks(81) }).expect(200);
    await teacher("put", result(mathPath, second)).send({ revision: 3, scores: marks(80) }).expect(200);
    await admin("get", `${reports}/${second}`).expect(404);
    await admin("post", `${reports}/${second}/approve`).send({ version: secondVersion }).expect(409);
    await reviewReport(classTeacher, `${reports}/${second}`, "send");
    const before = (await admin("get", reports).expect(200)).body.data;
    expect(before.approvableCount).toBe(2);
    const rejectionVersion = (await admin("get", report).expect(200)).body.data.version;
    await admin("post", report + "/reject").send({ version: rejectionVersion, offeringIds: [first.offeringId], reason: "Check the English mark" }).expect(200);
    expect((await admin("get", report).expect(200)).body.data).toMatchObject({
      status: "REJECTED", canApprove: false, rejection: { offeringIds: [first.offeringId], reason: "Check the English mark" },
    });
    await admin("post", reports + "/approve-all").send({ version: before.approvalVersion }).expect(409);
    expect((await admin("get", `${reports}/${second}`).expect(200)).body.data.status).toBe("AWAITING_ADMIN");
    expect((await teacher("get", result(mathPath, first.enrollmentId)).expect(200)).body.data).toMatchObject({
      status: "SUBMITTED", revision: 2, total: 83.75, correction: null,
    });

    await submit(result(musicPath, third), 60);
    await reviewReport(classTeacher, `${reports}/${third}`, "send");
    const ready = (await admin("get", reports + "?pageSize=1").expect(200)).body.data;
    expect(ready).toMatchObject({ approvableCount: 2, total: 3 });
    const approved = await admin("post", reports + "/approve-all").send({ version: ready.approvalVersion }).expect(200);
    expect(approved.body.data.approvedCount).toBe(2);
    expect((await admin("get", report).expect(200)).body.data.status).toBe("REJECTED");
    expect((await admin("get", `${reports}/${third}`).expect(200)).body.data).toMatchObject({ status: "APPROVED", percent: 60, position: 2 });

    const returned = (await teacher("get", first.path).expect(200)).body.data;
    expect(returned).toMatchObject({ status: "DRAFT", correction: { reason: "Check the English mark" } });
    await teacher("put", first.path).send({ revision: returned.revision, scores: marks(76.25) }).expect(200);
    await teacher("post", first.path + "/submit").send({ revision: returned.revision }).expect(200);
    expect((await admin("get", report).expect(200)).body.data).toMatchObject({ status: "REJECTED", canApprove: false });
    await reviewReport(classTeacher, report, "send");
    const resent = (await admin("get", reports).expect(200)).body.data;
    expect(resent.reports).toEqual(expect.arrayContaining([
      expect.objectContaining({ enrollmentId: first.enrollmentId, position: 1, status: "AWAITING_ADMIN" }),
      expect.objectContaining({ enrollmentId: second, position: 1, status: "APPROVED" }),
      expect.objectContaining({ enrollmentId: third, position: 3, status: "APPROVED" }),
    ]));
    await reviewReport(admin, report, "approve");

    await admin("put", late.path).send({ revision: 0, scores: marks(72) }).expect(201);
    await admin("post", late.path + "/submit").send({ revision: 1 }).expect(200);
    await withTenantTransaction(school.id, async (db) => {
      // Reproduce a subject approval recorded before the report workflow existed.
      const legacy = await db.academicResult.findFirstOrThrow({ where: { enrollmentId: late.enrollmentId } });
      await db.academicResult.update({
        where: { id: legacy.id }, data: { status: "APPROVED", classSignedOffAt: new Date(), revision: { increment: 1 } },
      });
      await db.academicTerm.update({ where: { id: termId }, data: { teacherEntryClosesAt: new Date(0) } });
    });
    expect((await admin("get", reportPath(entry, late)).expect(200)).body.data.status).toBe("APPROVED");
    await admin("post", "/terms").send({
      name: "Second Term", startsOn: `${nextYear}-01-10`, endsOn: `${nextYear}-04-05`, academicSessionId,
    }).expect(201);
    for (const path of [first.path, result(mathPath, first.enrollmentId)]) {
      const subject = (await admin("get", path).expect(200)).body.data;
      await admin("post", path + "/publish").send({ revision: subject.revision }).expect(200);
      expect((await admin("get", report).expect(200)).body.data.status).toBe("APPROVED");
    }
    expect(await withTenantTransaction(outsiderSchool.id, (db) => db.academicReportReview.count())).toBe(0);
    expect((await admin("get", `/audit-events?action=academic.report_rejected&entityId=${first.enrollmentId}`).expect(200)).body.meta.total).toBe(1);
  }, 45_000);
});
