import { afterAll, describe, expect, it } from "vitest";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { createLifecycleFixture, reportPath, reviewReport } from "../results/academic-result-workflow.fixture.js";

describe.skipIf(process.env.SILICA_DISPOSABLE_TEST_DB !== "1")("school operations", () => {
  afterAll(disconnectDatabase);

  it("reports real coverage and keeps saved result filters private and school scoped", async () => {
    const { school, admin, teacher, classTeacher, outsider, termId, termPath, entry, first, late, adminUserId } = await createLifecycleFixture();
    const before = (await admin("get", "/operations").expect(200)).body.data;
    expect(before).toMatchObject({ term: { id: termId }, availableCredits: 0, missingAllocations: 0,
      setup: { calendar: true, classSubjects: true, grading: true, teachers: true, enrollment: true }, pendingReviews: 0 });
    await teacher("get", "/operations").expect(403);
    await admin("delete", termPath + "/credits/students/" + late.studentId).expect(204);
    expect((await admin("get", "/operations").expect(200)).body.data).toMatchObject({ availableCredits: 1, missingAllocations: 1 });
    await admin("put", entry + "/lifecycle").send({ teacherEntryClosesAt: new Date(Date.now() + 3_600_000).toISOString() }).expect(200);
    await teacher("put", first.path).send({ revision: 0, scores: [{ componentKey: "exam", score: 59 }] }).expect(201);
    await teacher("post", first.path + "/submit").send({ revision: 1 }).expect(200);
    await reviewReport(classTeacher, reportPath(entry, first), "send");
    const reports = (await admin("get", "/operations").expect(200)).body.data;
    expect(reports.pendingReviews).toBe(1);

    const filters = { termId, queue: "results", status: "DRAFT", classId: first.classId, subjectId: first.subjectId };
    await teacher("post", "/result-filters", false).send({ name: "Drafts", filters }).expect(403);
    await teacher("post", "/result-filters").send({ name: "Other class", filters: { ...filters, classId: late.classId } }).expect(403);
    const id = (await teacher("post", "/result-filters").send({ name: "Drafts", filters }).expect(201)).body.data.id;
    expect((await teacher("get", "/result-filters").expect(200)).body.data).toEqual([{ id, name: "Drafts", filters }]);
    expect((await classTeacher("get", "/result-filters").expect(200)).body.data).toEqual([]);
    expect((await outsider("get", "/result-filters").expect(200)).body.data).toEqual([]);
    await admin("patch", "/result-filters/" + id).send({ name: "Stolen" }).expect(404);
    await teacher("patch", "/result-filters/" + id).send({ name: "My draft marks" }).expect(200);
    expect((await teacher("get", "/result-filters").expect(200)).body.data[0].name).toBe("My draft marks");
    await teacher("delete", "/result-filters/" + id).send({}).expect(200);
    expect((await teacher("get", "/result-filters").expect(200)).body.data).toEqual([]);

    await withTenantTransaction(school.id, async (db) => {
      const rows = Array.from({ length: 105 }, (_, i) => ({ schoolId: school.id, firstName: "CSV",
        lastName: String(i).padStart(3, "0"), admissionNumber: "CSV-" + i }));
      const students = await db.academicStudent.createManyAndReturn({ data: rows, select: { id: true } });
      await db.academicEnrollment.createMany({ data: students.map(({ id: studentId }) =>
        ({ schoolId: school.id, termId, studentId, classId: first.classId, startedById: adminUserId })) });
    });
    const csv = `/report-cards/terms/${termId}/classes/${first.classId}/exports/roster/csv-page`;
    await teacher("get", csv).expect(403);
    await outsider("get", csv).expect(404);
    const firstPage = (await admin("get", csv).expect(200)).body.data;
    expect(firstPage.rows).toHaveLength(100);
    expect(firstPage.nextCursor).toBeTruthy();
    const lastPage = (await admin("get", csv + "?" + new URLSearchParams({ cursor: firstPage.nextCursor, asOf: firstPage.asOf }))
      .expect(200)).body.data;
    expect(lastPage.rows).toHaveLength(6);
    expect(lastPage.nextCursor).toBeNull();
    expect(new Set([...firstPage.rows, ...lastPage.rows].map((row) => row[0])).size).toBe(106);
    expect((await admin("get", "/audit-events?action=academic.report_card_data_exported").expect(200)).body.meta.total).toBe(1);
  }, 50_000);
});
