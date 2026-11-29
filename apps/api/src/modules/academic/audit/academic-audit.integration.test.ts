import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it, vi } from "vitest";

import { env } from "../../../config/env.js";
import type { Prisma } from "../../../generated/prisma/client.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import * as audit from "../academic-audit.js";
import { createLifecycleFixture, publish } from "../results/academic-result-workflow.fixture.js";

async function privateAuditEvent(schoolId: string, eventId: string) {
  return managementDatabase.$transaction(async (db) => {
    await db.$queryRaw`SELECT set_config('app.current_tenant_id', ${schoolId}, true)`;
    return db.academicAuditDetail.findUnique({ where: { schoolId_eventId: { schoolId, eventId } }, select: { details: true } });
  });
}

const summary = "/audit-events";

describe.skipIf(process.env.SILICA_DISPOSABLE_TEST_DB !== "1")("academic audit trail", () => {
  afterAll(disconnectDatabase);

  it("stores exact private changes, exposes only the school's summaries, and rolls back when the audit write fails", async () => {
    expect(new URL(env.DATABASE_URL).pathname).toBe("/silica_result_entry_test");
    expect(new URL(env.MANAGEMENT_DATABASE_URL).pathname).toBe("/silica_result_entry_test");
    const { school, admin, teacher, outsider, outsiderSchool, entry, first, late, termPath } = await createLifecycleFixture();
    await admin("put", entry + "/lifecycle").send({ teacherEntryClosesAt: new Date(Date.now() + 60 * 60_000).toISOString() }).expect(200);
    const marks = (score: number) => [{ componentKey: "exam", score }];
    const initial = await teacher("put", first.path).set("x-request-id", "module7-audit-first-save").send({ revision: 0, scores: marks(72) }).expect(201);
    const resultId: string = initial.body.data.id;
    const adjusted = await teacher("put", first.path).send({ revision: 1, scores: marks(78) }).expect(200);
    const repeated = await teacher("put", first.path).send({ revision: 2, scores: marks(78) }).expect(200);
    expect(repeated.body.data.revision).toBe(adjusted.body.data.revision);

    const resultQuery = `${summary}?action=academic.result_saved&entityType=RESULT&entityId=${resultId}`;
    const recent = await admin("get", resultQuery + "&pageSize=1").expect(200);
    const event = recent.body.data[0];
    expect(recent.body.meta.total).toBe(2);
    expect(Object.keys(event).sort()).toEqual(["action", "actorUserId", "entityId", "entityType", "id", "occurredAt"]);
    expect(event).toMatchObject({ action: "academic.result_saved", entityId: resultId, entityType: "RESULT", actorUserId: expect.any(String) });
    const earlier = await admin("get", resultQuery + "&page=2&pageSize=1").expect(200);
    expect(earlier.body.data[0].id).not.toBe(event.id);
    expect(earlier.body.data[0].actorUserId).toBe(event.actorUserId);
    const from = encodeURIComponent(new Date(Date.parse(event.occurredAt) + 1).toISOString());
    expect((await admin("get", resultQuery + `&from=${from}`).expect(200)).body.data).toEqual([]);
    await admin("get", summary + "?schoolId=" + outsiderSchool.id).expect(400);
    await teacher("get", resultQuery).expect(403);
    expect((await outsider("get", resultQuery).expect(200)).body.data).toEqual([]);
    expect(await privateAuditEvent(school.id, event.id)).toMatchObject({
      details: { before: { revision: 1 }, after: { revision: 2 }, marks: [{ componentKey: "exam", before: 72, after: 78 }] },
    });
    expect(await privateAuditEvent(school.id, earlier.body.data[0].id)).toMatchObject({
      details: { before: null, marks: [{ componentKey: "exam", before: null, after: 72 }] },
    });
    expect(await withTenantTransaction(school.id, (db) => db.securityEvent.findUnique({
      where: { id: earlier.body.data[0].id }, select: { requestId: true, metadata: true },
    }))).toEqual({ requestId: "module7-audit-first-save", metadata: null });
    expect(await privateAuditEvent(outsiderSchool.id, event.id)).toBeNull();
    expect(await managementDatabase.academicAuditDetail.findUnique({
      where: { schoolId_eventId: { schoolId: school.id, eventId: event.id } },
    })).toBeNull();
    await expect(withTenantTransaction(school.id, (db) => db.academicAuditDetail.findMany())).rejects.toThrow(/permission denied/i);
    await expect(withTenantTransaction(school.id, (db) => db.securityEvent.updateMany({
      where: { id: event.id }, data: { eventType: "academic.scheme_created" },
    }))).rejects.toThrow(/permission denied/i);
    await expect(managementDatabase.academicAuditDetail.deleteMany({ where: { eventId: event.id } })).rejects.toThrow(/permission denied/i);
    await admin("post", summary).send({ actorUserId: randomUUID(), action: "academic.record_archived" }).expect(404);

    const legacyResult = randomUUID();
    const legacyEvent = await withTenantTransaction(school.id, (db) => db.securityEvent.create({ data: {
      schoolId: school.id, actorUserId: event.actorUserId, eventType: "academic.result_correction_requested", outcome: "SUCCESS",
      metadata: { resultId: legacyResult, reason: "Internal legacy note" },
    } }));
    const legacySummary = await admin("get", summary + "?entityId=" + legacyResult).expect(200);
    expect(legacySummary.body.data).toEqual([{
      id: legacyEvent.id, actorUserId: event.actorUserId, action: legacyEvent.eventType, entityId: legacyResult,
      entityType: "RESULT", occurredAt: legacyEvent.createdAt.toISOString(),
    }]);

    const versions = await admin("get", termPath + "/grading-configuration").expect(200);
    const current = versions.body.data[0];
    const gradingId = await publish(admin, "grading", { name: "Revised grading", passMark: 60,
      bands: [{ label: "Pass", minimum: 60 }, { label: "Fail", minimum: 0 }] });
    const chosen = { assessmentSchemeId: current.assessmentSchemeId, gradingSchemeId: gradingId };
    await admin("put", termPath + "/grading-configuration").send(chosen).expect(200);
    await admin("put", termPath + "/grading-configuration").send(chosen).expect(200);
    const gradingEvents = await admin("get", summary + "?action=academic.grading_configured&entityId=" + current.id).expect(200);
    expect(gradingEvents.body.meta.total).toBe(2);
    expect(await privateAuditEvent(school.id, gradingEvents.body.data[0].id)).toMatchObject({
      details: { before: { gradingSchemeId: current.gradingSchemeId }, after: chosen, classId: null, subjectId: null },
    });
    const assignments = await admin("get", termPath + "/assignments").expect(200);
    const subjectAssignment = assignments.body.data.find(({ classId, subjectOfferingId }: { classId: string; subjectOfferingId: string | null }) =>
      classId === first.classId && subjectOfferingId !== null);
    const newStaff = assignments.body.data.find(({ classId }: { classId: string }) => classId === late.classId);
    const replacement = await admin("post", `${termPath}/assignments/${subjectAssignment.id}/replace`).send({ staffId: newStaff.staffId }).expect(200);
    const replaced = await admin("get", summary + "?action=academic.teacher_replaced&entityId=" + replacement.body.data.id).expect(200);
    expect(await privateAuditEvent(school.id, replaced.body.data[0].id)).toMatchObject({
      details: { before: { assignmentId: subjectAssignment.id, staffId: subjectAssignment.staffId },
        after: { assignmentId: replacement.body.data.id, staffId: newStaff.staffId } },
    });

    const spare = (await admin("post", "/students").send({ firstName: "Spare", lastName: "Student", admissionNumber: "ROLLBACK" }).expect(201)).body.data;
    const append = audit.auditAcademicAction;
    const failure = vi.spyOn(audit, "auditAcademicAction").mockImplementationOnce((db, actor, action, type, id) =>
      append(db, actor, action, type, id, [] as unknown as Prisma.InputJsonObject));
    try {
      await admin("post", `/students/${spare.id}/archive`).send({}).expect(500);
      expect(failure).toHaveBeenCalledOnce();
    } finally {
      failure.mockRestore();
    }
    expect((await admin("get", `/students/${spare.id}`).expect(200)).body.data.archivedAt).toBeNull();
    expect((await admin("get", summary + "?entityId=" + spare.id).expect(200)).body.meta.total).toBe(0);
    await admin("post", `/students/${spare.id}/archive`).send({}).expect(200);
  }, 40_000);
});
