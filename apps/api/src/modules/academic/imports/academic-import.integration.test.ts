import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { createLifecycleFixture, publish } from "../results/academic-result-workflow.fixture.js";
import * as imports from "./academic-import.service.js";
import { processAcademicImportWork } from "./academic-import.worker.js";

const base = "/imports";

describe.skipIf(process.env.SILICA_DISPOSABLE_TEST_DB !== "1")("academic import jobs", () => {
  afterAll(disconnectDatabase);

  it("previews valid and invalid marks, preserves blank scores, and rolls back interrupted work before retry", async () => {
    const { school, admin, teacher, classTeacher, outsider, termId, termPath, entry, first, late, adminUserId } = await createLifecycleFixture();
    const assessmentSchemeId = await publish(admin, "assessment", { name: "Exam and test",
      components: [{ key: "exam", name: "Exam", maximum: 80 }, { key: "test", name: "Test", maximum: 20 }] });
    const gradingSchemeId = await publish(admin, "grading", { name: "Module seven marks", passMark: 50,
      bands: [{ label: "Pass", minimum: 50 }, { label: "Fail", minimum: 0 }] });
    await admin("put", termPath + "/grading-configuration").send({ assessmentSchemeId, gradingSchemeId }).expect(200);
    await admin("put", entry + "/lifecycle").send({ teacherEntryClosesAt: new Date(Date.now() + 3_600_000).toISOString() }).expect(200);
    await teacher("put", first.path).send({ revision: 0, scores: [{ componentKey: "test", score: 18 }] }).expect(201);
    const target = { kind: "MARKS", termId, offeringId: first.offeringId };
    const row = { number: 2, input: { enrollmentId: first.enrollmentId, revision: 1, scores: [{ componentKey: "exam", score: 0 }] } };
    await classTeacher("post", base + "/preview").send({ target, rows: [row] }).expect(403);
    await teacher("post", base + "/preview", false).send({ target, rows: [row] }).expect(403);
    const preview = await teacher("post", base + "/preview").send({ target, rows: [
      row,
      { number: 3, input: { ...row.input, revision: 0 } },
      { number: 4, input: { ...row.input, scores: [{ componentKey: "exam", score: 81 }] } },
      { number: 5, input: { ...row.input, enrollmentId: late.enrollmentId } },
    ] }).expect(200);
    expect(preview.body.data).toMatchObject([
      { number: 2, error: null }, { number: 3, error: { code: "RESULT_REVISION_CONFLICT" } },
      { number: 4, error: { message: expect.any(String) } }, { number: 5, error: { code: "NOT_FOUND" } },
    ]);
    expect((await teacher("get", first.path).expect(200)).body.data.scores).toEqual([{ componentKey: "test", score: 18 }]);

    const id = randomUUID();
    await teacher("post", base).send({ ...target, id, expectedRows: 1 }).expect(201);
    const job = base + "/" + id;
    await outsider("get", job).expect(404);
    await classTeacher("get", job).expect(404);
    await teacher("post", job + "/state").send({ action: "start" }).expect(409);
    const stage = () => teacher("post", job + "/rows").send({ rows: [row] }).expect(200, { data: { stagedRows: 1 } });
    await stage();
    await stage();
    await teacher("post", job + "/state").send({ action: "start" }).expect(200);
    const apply = imports.applyImportRow;
    const crash = vi.spyOn(imports, "applyImportRow").mockImplementationOnce(async (...args) => {
      await apply(...args);
      throw new Error("Fixture interruption after business write");
    });
    try { expect(await processAcademicImportWork()).toBe(true); }
    finally { crash.mockRestore(); }
    expect((await teacher("get", job).expect(200)).body.data).toMatchObject({ status: "FAILED", savedRows: 0 });
    expect((await teacher("get", first.path).expect(200)).body.data.revision).toBe(1);
    await teacher("post", job + "/state").send({ action: "retry" }).expect(200);
    await Promise.all([processAcademicImportWork(), processAcademicImportWork()]);

    expect((await teacher("get", job).expect(200)).body.data).toMatchObject({ status: "COMPLETED", savedRows: 1, rejectedRows: 0 });
    expect((await teacher("get", first.path).expect(200)).body.data).toMatchObject({
      revision: 2, status: "DRAFT", total: 18, scores: expect.arrayContaining([{ componentKey: "exam", score: 0 }, { componentKey: "test", score: 18 }]),
    });
    expect(await withTenantTransaction(school.id, (db) => db.academicImportRow.findMany({
      where: { jobId: id }, select: { input: true, targetKey: true },
    }))).toEqual([{ input: null, targetKey: null }]);

    const revokedId = randomUUID();
    const revokedJob = base + "/" + revokedId;
    await teacher("post", base).send({ ...target, id: revokedId, expectedRows: 1 }).expect(201);
    await teacher("post", revokedJob + "/rows").send({ rows: [{ ...row, input: {
      ...row.input, revision: 2, scores: [{ componentKey: "exam", score: 14 }],
    } }] }).expect(200);
    await teacher("post", revokedJob + "/state").send({ action: "start" }).expect(200);
    await withTenantTransaction(school.id, (db) => db.academicTeachingAssignment.updateMany({
      where: { schoolId: school.id, termId, subjectOfferingId: first.offeringId, endedAt: null },
      data: { endedAt: new Date(), endedById: adminUserId },
    }));
    await processAcademicImportWork();
    expect((await teacher("get", revokedJob).expect(200)).body.data).toMatchObject({ status: "FAILED", savedRows: 0 });
    await teacher("post", revokedJob + "/state").send({ action: "retry" }).expect(403);
    await teacher("post", revokedJob + "/state").send({ action: "cancel" }).expect(200);
    expect(await withTenantTransaction(school.id, (db) => db.academicResult.findFirst({
      where: { schoolId: school.id, enrollmentId: first.enrollmentId }, select: { revision: true },
    }))).toEqual({ revision: 2 });
  }, 60_000);

  it("processes a 1,000-row student roster while another request succeeds, and clears expired and cancelled inputs", async () => {
    const { school, admin, termId, first } = await createLifecycleFixture();
    const id = randomUUID();
    const target = { kind: "STUDENTS", termId };
    const payload = (offset: number, size: number) => Array.from({ length: size }, (_, index) => ({
      number: offset + index + 2, input: { key: randomUUID(), classId: first.classId,
        student: { firstName: "Bulk", lastName: "Fixture", admissionNumber: "BULK-" + (offset + index) } },
    }));
    await admin("post", base).send({ ...target, id, expectedRows: 1000 }).expect(201);
    const job = base + "/" + id;
    for (let offset = 0; offset < 1000; offset += 20) {
      await admin("post", job + "/rows").send({ rows: payload(offset, 20) }).expect(200);
    }
    await admin("post", job + "/state").send({ action: "start" }).expect(200);
    const worker = (async () => { for (let index = 0; index < 1000; index++) await processAcademicImportWork(); })();
    const during = await admin("get", job).expect(200);
    expect(during.body.data.savedRows).toBeLessThan(1000);
    await admin("get", "/classes").expect(200);
    await worker;
    expect((await admin("get", job).expect(200)).body.data).toMatchObject({ status: "COMPLETED", savedRows: 1000 });
    expect(await withTenantTransaction(school.id, (db) => db.academicStudent.count({ where: { admissionNumber: { startsWith: "BULK-" } } }))).toBe(1000);

    const cancelId = randomUUID();
    const cancel = base + "/" + cancelId;
    await admin("post", base).send({ ...target, id: cancelId, expectedRows: 2 }).expect(201);
    await admin("post", cancel + "/rows").send({ rows: payload(1000, 2) }).expect(200);
    await admin("post", cancel + "/state").send({ action: "start" }).expect(200);
    await processAcademicImportWork();
    await admin("post", cancel + "/state").send({ action: "cancel" }).expect(200);
    expect((await admin("get", cancel).expect(200)).body.data).toMatchObject({ status: "CANCELLED", savedRows: 1, rejectedRows: 0 });

    const expireId = randomUUID();
    await admin("post", base).send({ ...target, id: expireId, expectedRows: 2 }).expect(201);
    await admin("post", base + "/" + expireId + "/rows").send({ rows: payload(2000, 1) }).expect(200);
    await withTenantTransaction(school.id, (db) => db.academicImportJob.update({
      where: { schoolId_id: { schoolId: school.id, id: expireId } }, data: { expiresAt: new Date(0) },
    }));
    await processAcademicImportWork();
    expect((await admin("get", base + "/" + expireId).expect(200)).body.data.status).toBe("EXPIRED");
    expect(await withTenantTransaction(school.id, (db) => db.academicImportRow.count({ where: { status: "PENDING" } }))).toBe(0);
  }, 150_000);
});
