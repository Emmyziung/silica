import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { createEmailOutboxWorker } from "../../email/email-outbox.worker.js";
import { EmailProviderError } from "../../email/email-provider.errors.js";
import type { EmailTemplateMessage } from "../../email/email.types.js";
import { postmarkWebhookService } from "../../email/postmark-webhook.service.js";
import { createLifecycleFixture, issueSession, reportPath, reviewReport } from "../results/academic-result-workflow.fixture.js";

const exam = (score: number) => [{ componentKey: "exam", score }];

describe.skipIf(process.env.SILICA_DISPOSABLE_TEST_DB !== "1")("report card notifications", () => {
  afterAll(disconnectDatabase);
  afterEach(() => vi.useRealTimers());

  it("queues only issued versions, rechecks recipients before dispatch, handles delivery events and limits resends", async () => {
    const { school, outsiderSchool, admin, outsider, teacher, classTeacher, termId, entry, first, late, academicSessionId, nextYear } =
      await createLifecycleFixture();
    const studentEmail = "card-student@example.test";
    const parentEmail = "card-guardian@example.test";
    const student = await issueSession({ schoolId: school.id, role: "STUDENT", email: studentEmail });
    const guardian = await issueSession({ schoolId: school.id, role: "GUARDIAN", email: parentEmail });
    await admin("post", `/students/${first.studentId}/account`).send({ mode: "link", email: studentEmail }).expect(200);
    await admin("patch", `/students/${first.studentId}`).send({ parentEmail }).expect(200);
    await admin("post", `/students/${first.studentId}/guardian`).send({}).expect(200);

    const cardPath = `/report-cards/terms/${termId}/classes/${first.classId}/students/${first.enrollmentId}`;
    const statusPath = `/students/${first.studentId}/report-notifications`;
    const resend = statusPath + "/" + first.enrollmentId + "/resend";
    const accountPath = `/students/${first.studentId}/account`;
    const report = reportPath(entry, first);
    const storedNotices = () => withTenantTransaction(school.id, (db) => db.academicReportCardNotification.findMany({
      orderBy: [{ cardVersion: "asc" }, { attempt: "asc" }], include: { outbox: true },
    }));
    const statuses = async () => (await admin("get", statusPath).expect("Cache-Control", "private, no-store").expect(200)).body.data;

    await teacher("get", statusPath).expect(403);
    await outsider("get", statusPath).expect(404);
    await admin("post", resend, false).send({ role: "STUDENT", version: 1 }).expect(403);
    await admin("post", statusPath + "/" + late.enrollmentId + "/resend").send({ role: "STUDENT", version: 1 }).expect(404);
    expect(await statuses()).toEqual([]);

    await admin("put", entry + "/lifecycle").send({ teacherEntryClosesAt: new Date(Date.now() + 3_600_000).toISOString() }).expect(200);
    await teacher("put", first.path).send({ revision: 0, scores: exam(74) }).expect(201);
    await teacher("post", first.path + "/submit").send({ revision: 1 }).expect(200);
    await reviewReport(classTeacher, report, "send");
    await reviewReport(admin, report, "approve");
    await admin("post", "/terms").send({
      name: "Following term", academicSessionId, startsOn: `${nextYear}-01-10`, endsOn: `${nextYear}-04-05`,
    }).expect(201);
    await withTenantTransaction(school.id, (db) => db.academicTerm.update({ where: { id: termId }, data: { teacherEntryClosesAt: new Date(0) } }));
    await admin("post", first.path + "/publish").send({ revision: 3 }).expect(200);
    expect(await storedNotices()).toEqual([]);

    const issue = async () => {
      const preview = (await admin("get", cardPath).expect(200)).body.data.candidate.preview;
      return admin("post", cardPath + "/issue").send({ preview }).expect(200);
    };
    const preview = (await admin("get", cardPath).expect(200)).body.data.candidate.preview;
    const outcomes = await Promise.all([1, 2].map(() => admin("post", cardPath + "/issue").send({ preview }).expect(200)));
    expect(outcomes.map(({ body }) => body.data.issued).sort()).toEqual([0, 1]);
    const firstNotices = await storedNotices();
    expect(firstNotices).toHaveLength(2);
    const parentNotice = firstNotices.find(({ recipientUserId }) => recipientUserId === guardian.userId)!;
    const studentNotice = firstNotices.find(({ recipientUserId }) => recipientUserId === student.userId)!;
    expect(parentNotice).toMatchObject({ cardVersion: 1, attempt: 1, outbox: { kind: "REPORT_CARD_ISSUED", recipientEmail: parentEmail } });
    expect(await withTenantTransaction(outsiderSchool.id, (db) => db.academicReportCardNotification.count())).toBe(0);
    expect((await statuses())[0].recipients).toMatchObject([
      { role: "STUDENT", status: "QUEUED", canResend: false }, { role: "GUARDIAN", status: "QUEUED", canResend: false },
    ]);
    await admin("post", resend).send({ role: "STUDENT", version: 1 }).expect(409);
    await admin("delete", accountPath).expect(200);

    const sent: EmailTemplateMessage[] = [];
    let retryStudentOnce = true;
    const worker = createEmailOutboxWorker({
      async sendTemplate(message) {
        sent.push(message);
        if (message.recipientEmail === studentEmail && retryStudentOnce) {
          retryStudentOnce = false;
          throw new EmailProviderError("POSTMARK_HTTP_503", true);
        }
        if (message.recipientEmail === "student-new@example.test") {
          // Postmark can accept the request and deliver while the original HTTP connection times out.
          await postmarkWebhookService.process({ RecordType: "Delivery", MessageID: message.outboxId,
            Metadata: { outboxId: message.outboxId } });
          throw new EmailProviderError("POSTMARK_NETWORK_ERROR", true);
        }
        return { providerMessageId: message.outboxId };
      },
    });
    const drainWorker = async () => {
      for (let i = 0; i < 75; i++) if (await worker.processOne() === "EMPTY") return;
      throw new Error("The test email queue did not drain.");
    };
    await drainWorker();
    expect(sent.filter(({ outboxId }) => outboxId === studentNotice.outboxMessageId)).toEqual([]);
    expect(sent.find(({ outboxId }) => outboxId === parentNotice.outboxMessageId)?.templateModel).toEqual({
      schoolName: school.name, portalUrl: expect.stringMatching(/\/parent$/u), updated: false,
    });
    expect((await statuses())[0].recipients).toMatchObject([{ role: "GUARDIAN", status: "SENT" }]);

    const event = { MessageID: parentNotice.outboxMessageId, Metadata: { outboxId: parentNotice.outboxMessageId } };
    const delivered = { ...event, RecordType: "Delivery", DeliveredAt: new Date().toISOString() };
    await postmarkWebhookService.process(delivered);
    expect((await statuses())[0].recipients).toMatchObject([{ role: "GUARDIAN", status: "DELIVERED" }]);
    await postmarkWebhookService.process({ ...event, RecordType: "Bounce", Inactive: true });
    await expect(postmarkWebhookService.process(delivered)).resolves.toEqual({ duplicate: true });
    await postmarkWebhookService.process({ ...delivered, DeliveredAt: new Date(0).toISOString() });
    expect((await statuses())[0].recipients).toMatchObject([{ role: "GUARDIAN", status: "SUPPRESSED", canResend: false }]);
    await admin("post", resend).send({ role: "GUARDIAN", version: 1 }).expect(409);

    await admin("post", accountPath).send({ mode: "link", email: studentEmail }).expect(200);
    expect((await statuses())[0].recipients[0]).toMatchObject({ role: "STUDENT", status: "SKIPPED", canResend: false });
    await admin("post", resend).send({ role: "STUDENT", version: 1 }).expect(429);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 5 * 60_000 + 1_000);
    const repeated = await Promise.all([1, 2].map(() => admin("post", resend).send({ role: "STUDENT", version: 1 })));
    expect(repeated.map(({ status }) => status).sort()).toEqual([200, 409]);
    await drainWorker();
    expect((await statuses())[0].recipients[0]).toMatchObject({ role: "STUDENT", status: "RETRYING", canResend: false });
    vi.setSystemTime(Date.now() + 120_000);
    await drainWorker();
    expect((await statuses())[0].recipients[0]).toMatchObject({ role: "STUDENT", status: "SENT" });
    const sentToStudent = sent.filter(({ recipientEmail }) => recipientEmail === studentEmail);
    expect(sentToStudent).toHaveLength(2);
    expect(sentToStudent[0]?.outboxId).toBe(sentToStudent[1]?.outboxId);
    expect((await admin("get", "/audit-events?action=academic.report_card_notification_resent").expect(200)).body.meta.total).toBe(1);

    await admin("post", first.path + "/request-correction").send({ revision: 4, reason: "Correct the marks" }).expect(200);
    await teacher("put", first.path).send({ revision: 5, scores: exam(88) }).expect(200);
    await teacher("post", first.path + "/submit").send({ revision: 6 }).expect(200);
    await reviewReport(classTeacher, report, "send");
    await reviewReport(admin, report, "approve");
    await admin("post", first.path + "/publish").send({ revision: 8 }).expect(200);
    expect(await storedNotices()).toHaveLength(3);
    expect((await issue()).body.data.issued).toBe(1);
    expect((await issue()).body.data.issued).toBe(0);
    const replacement = (await storedNotices()).filter(({ cardVersion }) => cardVersion === 2);
    expect(replacement).toMatchObject([{ recipientUserId: student.userId, attempt: 1 }]);
    await admin("post", resend).send({ role: "STUDENT", version: 1 }).expect(409);
    await withTenantTransaction(school.id, (db) => db.user.update({
      where: { id: student.userId }, data: { email: "student-new@example.test", normalizedEmail: "student-new@example.test" },
    }));
    await drainWorker();
    expect(sent.filter(({ outboxId }) => outboxId === replacement[0]?.outboxMessageId)).toEqual([]);
    expect((await statuses())[0]).toMatchObject({ version: 2, recipients: [
      { role: "STUDENT", status: "NOT_SENT", canResend: true }, { role: "GUARDIAN", status: "SUPPRESSED" },
    ] });
    await admin("post", resend).send({ role: "STUDENT", version: 2 }).expect(200);
    await drainWorker();
    expect(sent.find(({ recipientEmail }) => recipientEmail === "student-new@example.test")?.templateModel).toMatchObject({
      updated: true, portalUrl: expect.stringMatching(/\/student$/u),
    });
    expect((await statuses())[0].recipients[0]).toMatchObject({ role: "STUDENT", status: "DELIVERED" });

    const cancel = statusPath + "/" + first.enrollmentId + "/cancel";
    await admin("post", cancel).send({ role: "STUDENT", version: 2 }).expect(409);
    await admin("put", cardPath + "/comments").send({ teacher: "Revised class teacher comment", principal: "" }).expect(200);
    await issue();
    expect((await statuses())[0].recipients[0]).toMatchObject({ role: "STUDENT", status: "QUEUED", canCancel: true });
    await outsider("post", cancel).send({ role: "STUDENT", version: 3 }).expect(404);
    await admin("post", cancel, false).send({ role: "STUDENT", version: 3 }).expect(403);
    await admin("post", cancel).send({ role: "STUDENT", version: 3 }).expect(200, { data: { cancelled: true } });
    expect((await statuses())[0].recipients[0]).toMatchObject({ role: "STUDENT", status: "CANCELLED", canCancel: false });
    const cancelledId = (await storedNotices()).find(({ cardVersion }) => cardVersion === 3)?.outboxMessageId;
    expect(cancelledId).toBeDefined();
    await drainWorker();
    expect(sent.some(({ outboxId }) => outboxId === cancelledId)).toBe(false);
    expect((await admin("get", "/audit-events?action=academic.report_card_notification_cancelled").expect(200)).body.meta.total).toBe(1);
  }, 55_000);
});
