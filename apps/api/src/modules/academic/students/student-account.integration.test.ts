import request from "supertest";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../../app.js";
import { env } from "../../../config/env.js";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { compromisedPasswordChecker } from "../../auth/password/compromised-password.service.js";
import { emailOutboxCryptography } from "../../email/email-outbox.crypto.js";
import { createLifecycleFixture, reportPath, reviewReport } from "../results/academic-result-workflow.fixture.js";

describe.skipIf(process.env.SILICA_DISPOSABLE_TEST_DB !== "1")("student account access", () => {
  afterAll(disconnectDatabase);
  afterEach(() => vi.useRealTimers());

  it("invites, activates, signs in by username, and removes access from an existing session", async () => {
    const { school, outsiderSchool, admin, outsider, teacher, classTeacher, termId, entry, first, late, academicSessionId, nextYear } =
      await createLifecycleFixture();
    const path = `/students/${first.studentId}/account`;
    const email = "student-account@example.test";
    const username = "student-account";
    const invitation = { mode: "invite", email, username };
    await teacher("post", path).send(invitation).expect(403);
    await admin("post", path, false).send(invitation).expect(403);
    await outsider("post", path).send(invitation).expect(404);
    const assertInvited = await admin("post", path).send(invitation).expect(200);
    expect(assertInvited.body.data).toEqual({ linked: true, invited: true });
    await admin("post", `/students/${late.studentId}/account`).send({ mode: "link", email }).expect(409);
    await admin("post", path + "/resend").send({}).expect(429);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 61_000);
    await admin("post", path + "/resend").send({}).expect(200);

    const password = "student chooses a secure example password";
    const proof = await withTenantTransaction(school.id, async (db) => {
      const message = await db.emailOutboxMessage.findFirstOrThrow({
        where: { recipientEmail: email, kind: "ACCOUNT_ACTIVATION" }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
      const model = emailOutboxCryptography.reveal(message, {
        encryptedTemplateModel: Buffer.from(message.encryptedTemplateModel), encryptionKeyVersion: message.encryptionKeyVersion,
        encryptionNonce: Buffer.from(message.encryptionNonce), encryptionTag: Buffer.from(message.encryptionTag),
      });
      const fragment = new URLSearchParams(new URL(String(model.activationUrl)).hash.slice(1));
      return { challengeId: fragment.get("challenge"), challengeSecret: fragment.get("challenge_secret"),
        flowId: fragment.get("flow"), flowToken: fragment.get("flow_token"), password };
    });
    const app = request(createApp({ allowDevelopmentTenantHeader: true }));
    const origin = env.TENANT_APP_ORIGIN_TEMPLATE.replace("{schoolSlug}", school.slug);
    const csrf = await app.get("/api/v1/auth/csrf-token").set("x-school-slug", school.slug).expect(200);
    const cookies = (response: request.Response) => ((response.headers["set-cookie"] ?? []) as string[])
      .map((cookie) => cookie.split(";", 1)[0]).join("; ");
    const preAuth = (path: string) => app.post("/api/v1/auth/" + path).set("x-school-slug", school.slug).set("origin", origin)
      .set("sec-fetch-site", "same-origin").set("x-csrf-token", csrf.body.data.csrfToken).set("cookie", cookies(csrf));
    vi.spyOn(compromisedPasswordChecker, "isCompromised").mockResolvedValue(false);
    expect((await preAuth("activate-account").send(proof).expect(200)).body.data).toMatchObject({ status: "ACTIVE", username });
    const login = await preAuth("login").send({ identifier: username, password }).expect(200);
    const student = (path: string, slug = school.slug) => app.get("/api/v1/" + path).set("x-school-slug", slug).set("cookie", cookies(login));

    expect((await student("student/published").expect(200)).body.data).toMatchObject({ student: { id: first.studentId }, terms: [] });
    await student("student/published", outsiderSchool.slug).expect(401);
    await student(`guardian/students/${first.studentId}/published`).expect(403);
    await student(`academic/students/${first.studentId}`).expect(403);
    const cardPath = `/report-cards/terms/${termId}/classes/${first.classId}/students/${first.enrollmentId}`;
    const scores = [{ componentKey: "exam", score: 73 }];
    await admin("put", entry + "/lifecycle").send({ teacherEntryClosesAt: new Date(Date.now() + 3_600_000).toISOString() }).expect(200);
    await teacher("put", first.path).send({ revision: 0, scores }).expect(201);
    expect((await student("student/published").expect(200)).body.data.placements).toEqual([]);
    await teacher("post", first.path + "/submit").send({ revision: 1 }).expect(200);
    await reviewReport(classTeacher, reportPath(entry, first), "send");
    await reviewReport(admin, reportPath(entry, first), "approve");
    await admin("post", "/terms").send({
      name: "Next term", academicSessionId, startsOn: `${nextYear}-01-10`, endsOn: `${nextYear}-04-05`,
    }).expect(201);
    await withTenantTransaction(school.id, (db) => db.academicTerm.update({ where: { id: termId }, data: { teacherEntryClosesAt: new Date(0) } }));
    await admin("post", first.path + "/publish").send({ revision: 3 }).expect(200);
    expect((await student("student/published").expect(200)).body.data.placements[0]).toMatchObject({
      reportCards: [], results: [{ versions: [{ total: 73 }] }],
    });
    const preview = (await admin("get", cardPath).expect(200)).body.data.candidate.preview;
    await admin("post", cardPath + "/issue").send({ preview }).expect(200);

    const ownCard = `student/report-cards/${first.enrollmentId}/versions/1`;
    const otherCard = `student/report-cards/${late.enrollmentId}/versions/1`;
    expect((await student(ownCard + "?download=pdf").expect("Cache-Control", "private, no-store").expect(200)).body.data)
      .toMatchObject({ version: 1, snapshot: { subjects: [{ totalHundredths: 7300 }] } });
    await student(otherCard).expect(404);

    await admin("delete", path).expect(200);
    expect((await student("student/published").expect(200)).body.data).toBeNull();
    await student(ownCard + "?download=pdf").expect(404);
    expect((await admin("post", path).send({ mode: "link", email }).expect(200)).body.data)
      .toEqual({ linked: true, invited: false });
    await student(ownCard).expect(200);
    await admin("post", path + "/resend").send({}).expect(404);
  }, 45_000);
});
