import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { env } from "../../../config/env.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { createLifecycleFixture, reportPath, reviewReport } from "../results/academic-result-workflow.fixture.js";

describe.skipIf(process.env.SILICA_DISPOSABLE_TEST_DB !== "1")("academic withdrawal and archival", () => {
  afterAll(disconnectDatabase);

  it("withdraws students, preserves their results and credits, and serializes enrollment against archival", async () => {
    expect(new URL(env.DATABASE_URL).pathname).toBe("/silica_result_entry_test");
    expect(new URL(env.MANAGEMENT_DATABASE_URL).pathname).toBe("/silica_result_entry_test");
    const { school, admin, teacher, outsider, platform, termId, termPath, entry, first, late,
      academicSessionId, nextYear } = await createLifecycleFixture();
    const placement = `${termPath}/enrollments`;
    const withdrawal = (id: string) => `${placement}/${id}/withdraw`;
    const archive = (id: string) => `/students/${id}/archive`;
    const newStudent = async (admissionNumber: string) => (await admin("post", "/students")
      .send({ admissionNumber, firstName: "Fixture", lastName: "Student" }).expect(201)).body.data.id as string;
    const scores = [{ componentKey: "exam", score: 75 }];

    await admin("post", archive(first.studentId)).send({}).expect(409);
    await outsider("post", withdrawal(first.enrollmentId)).send({}).expect(404);
    await teacher("post", withdrawal(first.enrollmentId)).send({}).expect(403);
    await admin("post", withdrawal(first.enrollmentId), false).send({}).expect(403);
    await admin("post", withdrawal(first.enrollmentId)).send({ endedById: randomUUID() }).expect(400);
    await admin("put", "/result-entry/review-policy").send({ classReviewRequired: false }).expect(200);
    await admin("put", entry + "/lifecycle").send({ teacherEntryClosesAt: new Date(Date.now() + 60 * 60_000).toISOString() }).expect(200);
    for (const [writer, target] of [[teacher, first], [admin, late]] as const) {
      await writer("put", target.path).send({ revision: 0, scores }).expect(201);
      await writer("post", target.path + "/submit").send({ revision: 1 }).expect(200);
      await reviewReport(admin, reportPath(entry, target), "approve");
    }
    await withTenantTransaction(school.id, (db) => db.academicTerm.update({
      where: { id: termId }, data: { teacherEntryClosesAt: new Date(0) },
    }));
    await admin("post", "/terms").send({
      name: "Second Term", startsOn: `${nextYear}-01-10`, endsOn: `${nextYear}-04-05`, academicSessionId,
    }).expect(201);
    await admin("post", first.path + "/publish").send({ revision: 3 }).expect(200);

    const withdrawalStarted = Date.now();
    const withdrawn = await admin("post", withdrawal(late.enrollmentId)).send({}).expect(200);
    expect(withdrawn.body.data).toMatchObject({ endedAt: expect.any(String), endedById: expect.any(String), endReason: "WITHDRAWAL" });
    expect(Date.parse(withdrawn.body.data.endedAt)).toBeGreaterThanOrEqual(withdrawalStarted);
    expect(Date.parse(withdrawn.body.data.endedAt)).toBeLessThanOrEqual(Date.now());
    expect((await admin("post", withdrawal(late.enrollmentId)).send({}).expect(200)).body.data).toEqual(withdrawn.body.data);
    expect((await admin("get", late.offeringPath + "/roster").expect(200)).body.data).toEqual([]);
    expect((await admin("get", late.path).expect(200)).body.data).toMatchObject({ status: "APPROVED", scores });
    await admin("post", late.path + "/publish").send({ revision: 3 }).expect(409);
    await admin("post", late.path + "/request-correction").send({ revision: 3, reason: "Change withdrawn result" }).expect(409);
    await admin("delete", `${termPath}/credits/students/${late.studentId}`).expect(409);
    await admin("post", withdrawal(first.enrollmentId)).send({}).expect(200);
    const archived = await admin("post", archive(first.studentId)).send({}).expect(200);
    expect(archived.body.data.archivedAt).toEqual(expect.any(String));
    expect((await admin("post", archive(first.studentId)).send({}).expect(200)).body.data).toEqual(archived.body.data);
    expect((await admin("get", "/students").expect(200)).body.data).toMatchObject([{ id: late.studentId }]);
    expect((await admin("get", "/students?includeArchived=true").expect(200)).body.meta.total).toBe(2);
    await admin("get", `/students/${first.studentId}`).expect(200);
    await admin("get", placement + "/" + first.enrollmentId).expect(200);
    await admin("post", placement).send({ studentId: first.studentId, classId: late.classId }).expect(409);

    const unused = await newStudent("UNUSED");
    const unusedPlacement = await admin("post", placement).send({ studentId: unused, classId: first.classId }).expect(201);
    await platform("post", `/schools/${school.id}${termPath}/credit-grants`).send({ paymentReference: randomUUID(), quantity: 1 }).expect(201);
    const credit = `${termPath}/credits/students/${unused}`;
    await admin("put", credit).send({}).expect(200);
    await admin("post", withdrawal(unusedPlacement.body.data.id)).send({}).expect(200);
    await admin("delete", credit).expect(204);
    expect((await admin("get", termPath + "/credits").expect(200)).body.data).toEqual({ purchased: 3, activated: 2, used: 2, available: 1 });

    const racingStudent = await newStudent("RACE");
    const [enrollmentRace, archiveRace] = await Promise.all([
      admin("post", placement).send({ studentId: racingStudent, classId: first.classId }),
      admin("post", archive(racingStudent)).send({}),
    ]);
    if (enrollmentRace.status === 201) {
      expect(archiveRace.status, archiveRace.text).toBe(409);
      await admin("post", withdrawal(enrollmentRace.body.data.id)).send({}).expect(200);
    } else {
      expect(enrollmentRace.status, enrollmentRace.text).toBe(409);
      expect(archiveRace.status, archiveRace.text).toBe(200);
    }
    await admin("post", termPath + "/close").send({}).expect(200);
    await admin("post", first.path + "/request-correction").send({ revision: 4, reason: "Correct a published mark" }).expect(200);
    await teacher("put", first.path).send({ revision: 5, scores: [{ componentKey: "exam", score: 78 }] }).expect(200);
    expect((await admin("get", first.path + "/publications").expect(200)).body.data)
      .toMatchObject([{ version: 1, scores }]);

    for (const [action, id] of [["academic.enrollment_withdrawn", late.enrollmentId], ["academic.record_archived", first.studentId]]) {
      const events = await admin("get", `/audit-events?action=${action}&entityId=${id}`).expect(200);
      expect(events.body.meta.total).toBe(1);
    }
  }, 40_000);
});
