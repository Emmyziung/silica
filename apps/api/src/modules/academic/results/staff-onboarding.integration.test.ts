import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";

import { createApp } from "../../../app.js";
import { env } from "../../../config/env.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { compromisedPasswordChecker } from "../../auth/password/compromised-password.service.js";
import { emailOutboxCryptography } from "../../email/email-outbox.crypto.js";
import { client, createLifecycleFixture, issueSession, publish, reportPath, reviewReport, schoolFixture } from "./academic-result-workflow.fixture.js";

const exam = [{ componentKey: "exam", score: 74 }];
const cutoff = () => new Date(Date.now() + 3_600_000).toISOString();

describe.skipIf(process.env.SILICA_DISPOSABLE_TEST_DB !== "1")("staff onboarding and parent access", () => {
  afterAll(disconnectDatabase);

  it("sets up an empty school, including grading rules and allocation of platform-granted credits", async () => {
    expect(new URL(env.DATABASE_URL).pathname).toBe("/silica_result_entry_test");
    const school = await schoolFixture();
    const { issued } = await issueSession({ schoolId: school.id, role: "SCHOOL_ADMIN", email: "admin@example.test" });
    const api = client(issued, school.slug);
    expect((await api("get", "/classes").expect(200)).body.data).toEqual([]);
    await api("get", "/terms/active").expect(200, { data: null });
    const a: string = (await api("post", "/classes").send({ name: "JSS 1A", parallelGroup: "JSS 1" }).expect(201)).body.data.id;
    const b: string = (await api("post", "/classes").send({ name: "JSS 1B", parallelGroup: "JSS 1" }).expect(201)).body.data.id;
    const unused: string = (await api("post", "/classes").send({ name: "Unused" }).expect(201)).body.data.id;
    await api("delete", `/classes/${unused}`).expect(200, { data: { id: unused } });

    const year: string = (await api("post", "/sessions").send({ name: "School year", startsOn: "2026-09-01", endsOn: "2027-07-01" }).expect(201)).body.data.id;
    const term: string = (await api("post", "/terms").send({ name: "First term", startsOn: "2026-09-01", endsOn: "2026-12-15", academicSessionId: year }).expect(201)).body.data.id;
    const subjectId: string = (await api("post", "/subjects").send({ name: "Geography" }).expect(201)).body.data.id;
    for (const classroom of [a, b]) {
      const response = await api("put", `/terms/${term}/classes/${classroom}/subjects`).send({ subjects: [{ subjectId, optional: true }] }).expect(200);
      expect(response.body.data).toMatchObject([{ subjectId, optional: true }]);
    }
    const teacher = await api("post", "/staff/invite").send({ displayName: "Ada Example", email: "ada@example.test" }).expect(201);
    const staffId: string = teacher.body.data.id;
    const batch = { staffId, classes: [a, b].map((classId) => ({ classId, subjectIds: [subjectId] })) };
    await api("put", `/terms/${term}/teacher-subjects`).send(batch).expect(200);
    await api("put", `/terms/${term}/teacher-subjects`).send(batch).expect(200);
    const assignments = await api("get", `/terms/${term}/assignments`).expect(200);
    expect(assignments.body.meta.total).toBe(2);
    const assessmentSchemeId = await publish(api, "assessment", {
      name: "Exam assessment", components: [{ key: "exam", name: "Exam", maximum: 100 }],
    });
    const gradingSchemeId = await publish(api, "grading", {
      name: "Pass marks", passMark: 50, bands: [{ label: "Pass", minimum: 50 }, { label: "Fail", minimum: 0 }],
    });
    await api("put", `/terms/${term}/grading-configuration`).send({ assessmentSchemeId, gradingSchemeId }).expect(200);
    const preview = await api("post", `/terms/${term}/grading-preview`).send({ classId: a, subjectId, scores: exam }).expect(200);
    expect(preview.body.data.result).toMatchObject({ status: "COMPLETE", total: 74, grade: "Pass" });

    const rows = [
      { key: randomUUID(), number: 2, classId: a, student: { firstName: "Bola", middleName: "Ayo", lastName: "Example", parentEmail: "parent@example.test" } },
      { key: randomUUID(), number: 3, classId: b, student: { firstName: "Kunle", lastName: "Example", admissionNumber: "EX-1" } },
      { key: randomUUID(), number: 4, classId: a, student: { firstName: "Ola", lastName: "Example", admissionNumber: "EX-1" } },
      { key: randomUUID(), number: 5, classId: b, student: { firstName: "Missing surname" } },
      { key: randomUUID(), number: 6, classId: unused, student: { firstName: "Missing", lastName: "Class" } },
    ];
    await api("post", "/students/import").send({ rows }).expect(409);
    await api("post", `/terms/${term}/activate`).send({}).expect(200);
    const next = await api("post", "/terms").send({ name: "Second term", startsOn: "2027-01-11", endsOn: "2027-04-10", academicSessionId: year }).expect(201);
    await api("post", "/students/import").send({ rows, expectedActiveTermId: next.body.data.id }).expect(409);
    expect((await api("get", "/students").expect(200)).body.meta.total).toBe(0);
    const imported = await api("post", "/students/import").send({ rows }).expect(200);
    expect(imported.body.data.accepted).toMatchObject([{ row: 2, admissionNumber: expect.stringMatching(/^[A-Z2-9]{8}$/u) }, { row: 3, admissionNumber: "EX-1" }]);
    expect(imported.body.data.errors.map(({ row }: { row: number }) => row)).toEqual([4, 5, 6]);
    const resumed = await api("post", "/students/import").send({ rows, expectedActiveTermId: term }).expect(200);
    expect(resumed.body.data.accepted).toEqual(imported.body.data.accepted);
    const enrolled = await api("get", `/terms/${term}/enrollments`).expect(200);
    expect(enrolled.body.meta.total).toBe(2);
    expect(enrolled.body.data).toEqual(expect.arrayContaining([a, b].map((classId, index) =>
      expect.objectContaining({ classId, studentId: imported.body.data.accepted[index].studentId }))));
    expect((await api("get", `/students/${imported.body.data.accepted[0].studentId}`).expect(200)).body.data)
      .toMatchObject({ middleName: "Ayo", parentEmail: "parent@example.test", userId: null });
    const studentIds = imported.body.data.accepted.map(({ studentId }: { studentId: string }) => studentId);
    const creditPath = `/terms/${term}/credits`;
    await api("put", `${creditPath}/students/${studentIds[0]}`).send({}).expect(409);
    const operator = await issueSession({ schoolId: null, role: "PLATFORM_ADMIN", email: `credit-${randomUUID()}@example.test` });
    await client(operator.issued)("post", `/schools/${school.id}/terms/${term}/credit-grants`).send({
      paymentReference: randomUUID(), quantity: studentIds.length,
    }).expect(201);
    for (const studentId of studentIds) await api("put", `${creditPath}/students/${studentId}`).send({}).expect(200);
    expect((await api("get", creditPath).expect(200)).body.data).toMatchObject({ available: 0, activated: studentIds.length });
    await api("delete", `/classes/${a}`).expect(409);
  }, 40_000);

  it("excludes and restores one student without saving or grading an elective", async () => {
    const { admin, teacher, classTeacher, outsider, first, termPath, entry, school } = await createLifecycleFixture();
    const subjectId: string = (await admin("get", `${termPath}/subject-offerings?classId=${first.classId}`).expect(200)).body.data[0].subjectId;
    await admin("put", `${termPath}/classes/${first.classId}/subjects`).send({ subjects: [{ subjectId, optional: true }] }).expect(200);
    await admin("put", `${entry}/lifecycle`).send({ teacherEntryClosesAt: cutoff() }).expect(200);
    const participation = `${first.offeringPath}/roster/${first.enrollmentId}/participation`;
    expect((await teacher("get", `${first.offeringPath}/roster?page=1&pageSize=25`).expect(200)).body.meta.total).toBe(1);
    await classTeacher("put", participation).send({ included: false }).expect(403);
    await outsider("put", participation).send({ included: false }).expect(404);
    await teacher("put", participation).send({ included: false }).expect(200, { data: { included: false } });
    expect((await teacher("get", `${first.offeringPath}/roster`).expect(200)).body.meta.total).toBe(0);
    const excluded = await teacher("get", `${first.offeringPath}/roster?participation=excluded`).expect(200);
    expect(excluded.body.data).toMatchObject([{ enrollmentId: first.enrollmentId, result: null }]);
    await teacher("put", first.path).send({ revision: 0, scores: exam }).expect(409);
    const resultCount = await withTenantTransaction(school.id, (db) => db.academicResult.count({ where: { enrollmentId: first.enrollmentId } }));
    expect(resultCount).toBe(0);
    await teacher("put", participation).send({ included: true }).expect(200, { data: { included: true } });
    await teacher("put", first.path).send({ revision: 0, scores: exam }).expect(201);
    await teacher("put", participation).send({ included: false }).expect(409);
  }, 40_000);

  it("lets one guardian activate by email and read only their linked children’s publications", async () => {
    const { school, outsiderSchool, admin, teacher, classTeacher, termId, entry, first, late, academicSessionId, nextYear } = await createLifecycleFixture();
    const third: string = (await admin("post", "/students").send({ firstName: "Other", lastName: "Student" }).expect(201)).body.data.id;
    const email = "shared-parent@example.test";
    const contact = `${entry}/classes/${first.classId}/contacts/${first.enrollmentId}`;
    expect((await classTeacher("get", `${entry}/contact-classes`).expect(200)).body.data).toMatchObject([{ id: first.classId, missingParentEmails: 1 }]);
    await teacher("put", contact).send({ parentEmail: email }).expect(403);
    await classTeacher("put", contact).send({ parentEmail: email }).expect(200);
    expect((await classTeacher("get", `${entry}/contact-classes`).expect(200)).body.data).toMatchObject([{ id: first.classId, missingParentEmails: 0 }]);
    await admin("patch", `/students/${late.studentId}`).send({ parentEmail: email }).expect(200);
    expect((await admin("post", `/students/${first.studentId}/guardian`).send({}).expect(200)).body.data.invited).toBe(true);
    expect((await admin("post", `/students/${late.studentId}/guardian`).send({}).expect(200)).body.data.invited).toBe(false);

    const activation = await withTenantTransaction(school.id, async (db) => {
      const parents = await db.user.findMany({ where: { normalizedEmail: email }, select: { role: true } });
      expect(parents).toEqual([{ role: "GUARDIAN" }]);
      const outbox = await db.emailOutboxMessage.findFirstOrThrow({ where: { recipientEmail: email } });
      const model = emailOutboxCryptography.reveal(outbox, {
        encryptedTemplateModel: Buffer.from(outbox.encryptedTemplateModel), encryptionKeyVersion: outbox.encryptionKeyVersion,
        encryptionNonce: Buffer.from(outbox.encryptionNonce), encryptionTag: Buffer.from(outbox.encryptionTag),
      });
      const fragment = new URLSearchParams(new URL(String(model.activationUrl)).hash.slice(1));
      return { challengeId: fragment.get("challenge"), challengeSecret: fragment.get("challenge_secret"),
        flowId: fragment.get("flow"), flowToken: fragment.get("flow_token"), password: "the parent chooses this demo password" };
    });
    const app = request(createApp({ allowDevelopmentTenantHeader: true }));
    const origin = env.TENANT_APP_ORIGIN_TEMPLATE.replace("{schoolSlug}", school.slug);
    const csrf = await app.get("/api/v1/auth/csrf-token").set("x-school-slug", school.slug).expect(200);
    const cookies = (response: request.Response) => ((response.headers["set-cookie"] ?? []) as string[]).map((cookie) => cookie.split(";", 1)[0]).join("; ");
    const preAuth = (path: string) => app.post(`/api/v1/auth/${path}`).set("x-school-slug", school.slug).set("origin", origin)
      .set("sec-fetch-site", "same-origin").set("x-csrf-token", csrf.body.data.csrfToken).set("cookie", cookies(csrf));
    vi.spyOn(compromisedPasswordChecker, "isCompromised").mockResolvedValue(false);
    await preAuth("activate-account").send(activation).expect(200);
    const login = await preAuth("login").send({ identifier: email, password: activation.password }).expect(200);
    const parent = (path: string, slug = school.slug) => app.get(`/api/v1/guardian/${path}`).set("x-school-slug", slug).set("cookie", cookies(login));
    expect((await parent("students").expect(200)).body.data.map(({ id }: { id: string }) => id).sort()).toEqual([first.studentId, late.studentId].sort());
    await parent(`students/${third}/results`).expect(404);
    await parent("students", outsiderSchool.slug).expect(401);

    await admin("put", `${entry}/lifecycle`).send({ teacherEntryClosesAt: cutoff() }).expect(200);
    await teacher("put", first.path).send({ revision: 0, scores: exam }).expect(201);
    expect((await parent(`students/${first.studentId}/results`).expect(200)).body.data.results).toEqual([]);
    await teacher("post", `${first.path}/submit`).send({ revision: 1 }).expect(200);
    await reviewReport(classTeacher, reportPath(entry, first), "send");
    await reviewReport(admin, reportPath(entry, first), "approve");
    expect((await parent(`students/${first.studentId}/results`).expect(200)).body.data.results).toEqual([]);
    await withTenantTransaction(school.id, (db) => db.academicTerm.update({ where: { id: termId }, data: { teacherEntryClosesAt: new Date(0) } }));
    await admin("post", "/terms").send({ name: "Second Term", startsOn: `${nextYear}-01-10`, endsOn: `${nextYear}-04-05`, academicSessionId }).expect(201);
    await admin("post", `${first.path}/publish`).send({ revision: 3 }).expect(200);
    expect((await parent(`students/${first.studentId}/results`).expect(200)).body.data.results).toMatchObject([{ total: 74, grade: "Pass", version: 1 }]);
    await admin("post", `${first.path}/request-correction`).send({ revision: 4, reason: "Confirm the final exam mark" }).expect(200);
    await teacher("put", first.path).send({ revision: 5, scores: [{ componentKey: "exam", score: 82 }] }).expect(200);
    await teacher("post", `${first.path}/submit`).send({ revision: 6 }).expect(200);
    await reviewReport(classTeacher, reportPath(entry, first), "send");
    await reviewReport(admin, reportPath(entry, first), "approve");
    expect((await parent(`students/${first.studentId}/results`).expect(200)).body.data.results).toMatchObject([{ total: 74, grade: "Pass", version: 1 }]);
    await admin("post", `${first.path}/publish`).send({ revision: 8 }).expect(200);
    expect((await parent(`students/${first.studentId}/results`).expect(200)).body.data.results).toMatchObject([{ total: 82, grade: "Pass", version: 2 }]);
    await admin("delete", `/students/${first.studentId}/guardian`).expect(200);
    await parent(`students/${first.studentId}/results`).expect(404);
    await parent(`students/${late.studentId}/results`).expect(200);
  }, 40_000);
});
