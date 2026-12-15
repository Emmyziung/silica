import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it, vi } from "vitest";

import { env } from "../../../config/env.js";
import type { Prisma } from "../../../generated/prisma/client.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import * as audit from "../academic-audit.js";
import { createLifecycleFixture, reportPath, reviewReport } from "./academic-result-workflow.fixture.js";

const scores = [{ componentKey: "exam", score: 78 }];
const futureCutoff = () => new Date(Date.now() + 60 * 60_000).toISOString();

describe.skipIf(process.env.SILICA_DISPOSABLE_TEST_DB !== "1")("academic boundary and consistency", () => {
  afterAll(disconnectDatabase);

  it("carries the school balance across terms and reserves the last credit only once", async () => {
    const { admin, school, platform, outsider, termPath, academicSessionId, nextYear, first } = await createLifecycleFixture();
    const next = await admin("post", "/terms").send({
      name: "Second Term", startsOn: `${nextYear}-01-10`, endsOn: `${nextYear}-04-05`, academicSessionId,
    }).expect(201);
    const nextPath = `/terms/${next.body.data.id}`;
    const { body: { data: student } } = await admin("post", "/students")
      .send({ admissionNumber: "NEW", firstName: "New", lastName: "Student" }).expect(201);

    await admin("post", termPath + "/enrollments").send({ studentId: student.id, classId: first.classId }).expect(201);
    await admin("post", nextPath + "/enrollments").send({ studentId: first.studentId, classId: first.classId }).expect(201);
    const reference = randomUUID();
    const grants = `/schools/${school.id}/credit-grants`;
    const grantInput = { quantity: 1, paymentReference: reference, reason: "Operator top-up for the school" };
    const granted = await platform("post", grants).send(grantInput).expect(201);
    await platform("post", grants).send(grantInput).expect(200);
    const details = await managementDatabase.$transaction(async (db) => {
      await db.$queryRaw`SELECT set_config('app.current_tenant_id', ${school.id}, true)`;
      const event = await db.securityEvent.findFirstOrThrow({ where: { schoolId: school.id, entityId: granted.body.data.id } });
      return db.academicAuditDetail.findFirstOrThrow({ where: { schoolId: school.id, eventId: event.id } });
    });
    expect(details.details).toMatchObject({ reason: grantInput.reason });
    const ledger = (await platform("get", grants).expect(200)).body;
    expect(ledger.data).toEqual(expect.arrayContaining([expect.objectContaining({ termId: null, paymentReference: reference })]));
    expect(ledger.meta.balance).toMatchObject({ purchased: 3, available: 1, activated: 2 });
    expect((await outsider("get", "/credits").expect(200)).body.data.available).toBe(0);

    const currentAllocation = termPath + "/credits/students/" + student.id;
    const nextAllocation = nextPath + "/credits/students/" + first.studentId;
    const [current, nextTerm] = await Promise.all([
      admin("put", currentAllocation).send({}), admin("put", nextAllocation).send({}),
    ]);
    expect([current.status, nextTerm.status].sort()).toEqual([200, 409]);
    await admin("delete", current.status === 200 ? currentAllocation : nextAllocation).expect(204);
    await admin("post", termPath + "/close").send({}).expect(200);
    await admin("post", nextPath + "/activate").send({}).expect(200);
    await admin("put", nextAllocation).send({}).expect(200);
    expect((await admin("get", nextPath + "/credits").expect(200)).body.data)
      .toEqual({ purchased: 3, activated: 1, used: 0, available: 0 });
  }, 40_000);

  it("keeps paginated results, term credits, grades, and audit reads within the authenticated school", async () => {
    expect(new URL(env.DATABASE_URL).pathname).toBe("/silica_result_entry_test");
    expect(new URL(env.MANAGEMENT_DATABASE_URL).pathname).toBe("/silica_result_entry_test");
    const a = await createLifecycleFixture();
    const b = await createLifecycleFixture();
    await a.admin("put", a.entry + "/lifecycle").send({ teacherEntryClosesAt: futureCutoff() }).expect(200);
    const saved = await a.teacher("put", a.first.path).send({ revision: 0, scores }).expect(201);

    for (const path of [a.first.offeringPath + "/roster", a.first.path, a.entry + "/queue",
      a.termPath + "/credits", a.termPath + "/grading-configuration", `/students/${a.first.studentId}`]) {
      await b.admin("get", path).expect(404);
    }
    await b.admin("post", b.termPath + "/enrollments").send({ classId: b.first.classId, studentId: a.first.studentId }).expect(404);
    await b.teacher("put", a.first.path).send({ revision: 1, scores }).expect(404);
    await a.admin("get", a.first.offeringPath + "/results/" + a.late.enrollmentId).expect(404);
    const hiddenAudit = await b.admin("get", `/audit-events?entityId=${saved.body.data.id}`).expect(200);
    expect(hiddenAudit.body).toEqual({ data: [], meta: { page: 1, pageSize: 25, total: 0 } });

    const firstPage = await b.admin("get", "/students?pageSize=1").expect(200);
    const secondPage = await b.admin("get", "/students?page=2&pageSize=1").expect(200);
    const pastEnd = await b.admin("get", "/students?page=3&pageSize=1").expect(200);
    expect(firstPage.body.meta).toEqual({ page: 1, pageSize: 1, total: 2 });
    expect(secondPage.body.meta).toEqual({ page: 2, pageSize: 1, total: 2 });
    expect(pastEnd.body).toEqual({ data: [], meta: { page: 3, pageSize: 1, total: 2 } });
    expect([firstPage.body.data[0].id, secondPage.body.data[0].id].sort()).toEqual([b.first.studentId, b.late.studentId].sort());
    await b.admin("get", "/students?pageSize=101").expect(400);
    await b.admin("get", b.termPath + "/enrollments?classId=" + a.first.classId).expect(404);

    await expect(withTenantTransaction(b.school.id, (db) => db.academicEnrollment.create({ data: {
      schoolId: b.school.id, termId: b.termId, classId: b.first.classId, studentId: a.first.studentId, startedById: b.adminUserId,
    } }))).rejects.toMatchObject({ code: "P2003" });
    expect(await withTenantTransaction(b.school.id, (db) => db.academicResult.count())).toBe(0);

    await withTenantTransaction(b.school.id, async (db) => {
      const rows = await db.academicStudent.findMany({ select: { id: true } });
      await b.admin("post", "/students").send({ admissionNumber: "SNAPSHOT", firstName: "Test", lastName: "Student" }).expect(201);
      expect(await db.academicStudent.count()).toBe(rows.length);
    }, "RepeatableRead");
    expect(await withTenantTransaction(b.school.id, (db) => db.academicStudent.count())).toBe(3);
  }, 40_000);

  it("rejects incompatible database writes and rolls back a publication if its audit insert fails", async () => {
    expect(new URL(env.DATABASE_URL).pathname).toBe("/silica_result_entry_test");
    expect(new URL(env.MANAGEMENT_DATABASE_URL).pathname).toBe("/silica_result_entry_test");
    const { admin, teacher, school, termId, termPath, entry, academicSessionId, nextYear, first } = await createLifecycleFixture();
    const scope = { schoolId: school.id, termId, classId: first.classId, offeringId: first.offeringId };
    const schemes = (await admin("get", termPath + "/grading-configuration").expect(200)).body.data[0];
    const draft = await admin("post", "/assessment-schemes").send({
      name: "Unpublished assessment", components: [{ key: "exam", name: "Exam", maximum: 100 }],
    }).expect(201);
    const pin = (assessmentSchemeId: string) => withTenantTransaction(school.id, (db) => db.academicOfferingGrading.create({
      data: { ...scope, assessmentSchemeId, gradingSchemeId: schemes.gradingSchemeId, assessmentSource: "SCHOOL", gradingSource: "SCHOOL" },
    }));
    await expect(pin(draft.body.data.id)).rejects.toThrow(/published schemes/u);
    await pin(schemes.assessmentSchemeId);
    const values = { scores, grade: "Pass", passed: true, totalHundredths: 7_800 };
    await expect(withTenantTransaction(school.id, (db) => db.academicResult.create({ data: {
      ...scope, ...values, studentId: first.studentId, enrollmentId: first.enrollmentId,
    } }))).rejects.toThrow(/spent credit/u);

    await admin("put", "/result-entry/review-policy").send({ classReviewRequired: false }).expect(200);
    await admin("put", entry + "/lifecycle").send({ teacherEntryClosesAt: futureCutoff() }).expect(200);
    const saved = await teacher("put", first.path).send({ revision: 0, scores }).expect(201);
    const resultId: string = saved.body.data.id;
    await expect(withTenantTransaction(school.id, (db) => db.academicResultPublication.create({ data: {
      schoolId: school.id, resultId, ...values, version: 1, resultRevision: 2, publishedAt: new Date(),
    } }))).rejects.toThrow(/approved result/u);
    await teacher("post", first.path + "/submit").send({ revision: 1 }).expect(200);
    await reviewReport(admin, reportPath(entry, first), "approve");
    await withTenantTransaction(school.id, (db) => db.academicTerm.update({ where: { id: termId },
      data: { teacherEntryClosesAt: new Date(0) } }));
    await admin("post", "/terms").send({
      name: "Second Term", startsOn: `${nextYear}-01-10`, endsOn: `${nextYear}-04-05`, academicSessionId,
    }).expect(201);

    const appendAudit = audit.auditAcademicAction;
    const failure = vi.spyOn(audit, "auditAcademicAction").mockImplementationOnce((db, actor, action, type, id) =>
      appendAudit(db, actor, action, type, id, [] as unknown as Prisma.InputJsonObject));
    try {
      await admin("post", first.path + "/publish").send({ revision: 3 }).expect(500)
        .expect(({ body }) => expect(body.error).toMatchObject({ code: "INTERNAL_SERVER_ERROR", requestId: expect.any(String) }));
      expect(failure).toHaveBeenCalledOnce();
    } finally {
      failure.mockRestore();
    }
    expect((await admin("get", first.path).expect(200)).body.data)
      .toMatchObject({ status: "APPROVED", revision: 3, officialPublication: null });
    expect((await admin("get", first.path + "/publications").expect(200)).body.meta.total).toBe(0);
    expect((await admin("get", entry + "/lifecycle").expect(200)).body.data.resultCorrectionsCloseAt).toBeNull();
    const query = `/audit-events?action=academic.result_published&entityId=${resultId}`;
    expect((await admin("get", query).expect(200)).body.meta.total).toBe(0);
    await admin("post", first.path + "/publish").send({ revision: 3 }).expect(200);
    expect((await admin("get", query).expect(200)).body.meta.total).toBe(1);
    expect((await admin("get", first.path + "/publications").expect(200)).body.data)
      .toMatchObject([{ version: 1, resultRevision: 4, scores }]);
  }, 40_000);
});
