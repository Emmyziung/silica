import { z } from "zod";
import type { Prisma } from "../../../generated/prisma/client.js";
import { withTenantTransaction, type TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError, RateLimitedError } from "../../../shared/errors/http-errors.js";
import { tenantEmailOrigin } from "../../email/email-link.js";
import { lockReportNoticeDelivery } from "../../email/email-outbox.repository.js";
import { emailOutboxService } from "../../email/email-outbox.service.js";
import { auditAcademicAction } from "../academic-audit.js";
import { requireAcademicRecord, requireActiveAcademicAdmin, writeAcademicRecord } from "../academic-transaction.js";
import { AcademicPeriodRepository } from "../periods/academic-period.repository.js";
import type { ResultActor } from "../results/academic-result-context.js";

const SEND_COOLDOWN_MS = 5 * 60_000;
export const reportCardRecipientRole = z.enum(["STUDENT", "GUARDIAN"]);
type RecipientRole = z.infer<typeof reportCardRecipientRole>;
type Card = { enrollmentId: string; version: number };
type Recipient = { userId: string; email: string; role: RecipientRole };
type Notice = Card & { recipient: Recipient; attempt: number };

const recipientFields = { id: true, normalizedEmail: true, role: true, status: true, emailVerifiedAt: true } as const;
const studentRecipientFields = {
  user: { select: recipientFields },
  guardianLink: { select: { guardian: { select: recipientFields } } },
} satisfies Prisma.AcademicStudentSelect;
type StudentRecipients = Prisma.AcademicStudentGetPayload<{ select: typeof studentRecipientFields }>;

function recipients({ user, guardianLink }: StudentRecipients): Recipient[] {
  const eligible: Recipient[] = [];
  if (user?.role === "STUDENT" && user.status === "ACTIVE" && user.emailVerifiedAt) {
    eligible.push({ userId: user.id, email: user.normalizedEmail, role: "STUDENT" });
  }
  const guardian = guardianLink?.guardian;
  if (guardian?.role === "GUARDIAN" && guardian.status === "ACTIVE" && guardian.emailVerifiedAt) {
    eligible.push({ userId: guardian.id, email: guardian.normalizedEmail, role: "GUARDIAN" });
  }
  return eligible;
}

async function suppressedAddresses(db: TenantTransaction, schoolId: string, addresses: string[]) {
  if (!addresses.length) return new Set<string>();
  const matching = await db.emailOutboxMessage.findMany({
    where: { schoolId, recipientEmail: { in: addresses },
      OR: [{ deliveryStatus: "SUPPRESSED" }, { lastErrorCode: "POSTMARK_ERROR_406" }] },
    select: { recipientEmail: true }, distinct: ["recipientEmail"],
  });
  return new Set(matching.map(({ recipientEmail }) => recipientEmail));
}

async function queueNotices(db: TenantTransaction, schoolId: string, notices: Notice[]) {
  if (!notices.length) return;
  const school = requireAcademicRecord(await db.school.findUnique({
    where: { id: schoolId }, select: { slug: true, name: true },
  }));
  const origin = tenantEmailOrigin(school.slug);
  const ids = await emailOutboxService.enqueueBatch(notices.map(({ recipient, version }) => ({
    schoolId, userId: recipient.userId, recipientEmail: recipient.email, kind: "REPORT_CARD_ISSUED",
    templateModel: { schoolName: school.name, portalUrl: new URL(recipient.role === "STUDENT" ? "/student" : "/parent", origin).href,
      updated: version > 1 },
  })), db);
  await db.academicReportCardNotification.createMany({ data: notices.map(({ enrollmentId, version, recipient, attempt }, index) => {
    const outboxMessageId = ids[index];
    if (!outboxMessageId) throw new Error("Report card notification is missing its outbox message.");
    return { schoolId, enrollmentId, cardVersion: version, recipientUserId: recipient.userId, attempt, outboxMessageId };
  }) });
}

export async function queueIssuedCardNotices(db: TenantTransaction, schoolId: string, cards: Card[]) {
  const enrolled = await db.academicEnrollment.findMany({
    where: { schoolId, id: { in: cards.map(({ enrollmentId }) => enrollmentId) } },
    select: { id: true, student: { select: studentRecipientFields } },
  });
  const byEnrollment = new Map(enrolled.map(({ id, student }) => [id, recipients(student)]));
  const notices = cards.flatMap((card) => (byEnrollment.get(card.enrollmentId) ?? []).map((recipient) => ({
    ...card, recipient, attempt: 1,
  })));
  const suppressed = await suppressedAddresses(db, schoolId, notices.map(({ recipient }) => recipient.email));
  await queueNotices(db, schoolId, notices.filter(({ recipient }) => !suppressed.has(recipient.email)));
}

const deliveryFields = {
  status: true, deliveryStatus: true, recipientEmail: true, lastErrorCode: true, createdAt: true, updatedAt: true,
} satisfies Prisma.EmailOutboxMessageSelect;
type Delivery = Prisma.EmailOutboxMessageGetPayload<{ select: typeof deliveryFields }>;

function deliveryStatus(outbox: Delivery | undefined, cancelledAt?: Date | null) {
  if (outbox?.deliveryStatus === "SUPPRESSED" || outbox?.lastErrorCode === "REPORT_CARD_RECIPIENT_SUPPRESSED") return "SUPPRESSED";
  if (!outbox) return "NOT_SENT";
  if (outbox.deliveryStatus === "DELIVERED") return "DELIVERED";
  if (outbox.deliveryStatus === "BOUNCED") return "BOUNCED";
  if (outbox.status === "SENT") return "SENT";
  if (cancelledAt) return "CANCELLED";
  if (outbox.lastErrorCode === "REPORT_CARD_RECIPIENT_UNAVAILABLE") return "SKIPPED";
  if (outbox.status === "DEAD_LETTER") return "FAILED";
  if (outbox.status === "FAILED") return "RETRYING";
  return "QUEUED";
}

export function listReportCardNotices(actor: ResultActor, studentId: string) {
  const { schoolId } = actor;
  return withTenantTransaction(schoolId, async (db) => {
    const student = requireAcademicRecord(await db.academicStudent.findFirst({
      where: { schoolId, id: studentId }, select: { ...studentRecipientFields, enrollments: {
        where: { reportCards: { some: {} } }, orderBy: [{ term: { startsOn: "desc" } }, { startedAt: "desc" }, { id: "asc" }],
        select: {
          id: true, classroom: { select: { name: true } }, term: { select: { name: true, session: { select: { name: true } } } },
          reportCards: { orderBy: { version: "desc" }, take: 1, select: {
            version: true, issuedAt: true, notifications: { orderBy: { attempt: "desc" },
              select: { recipientUserId: true, cancelledAt: true, outbox: { select: deliveryFields } } },
          } },
        },
      } },
    }));
    const eligible = recipients(student);
    const suppressed = await suppressedAddresses(db, schoolId, eligible.map(({ email }) => email));
    const now = Date.now();
    return student.enrollments.flatMap(({ id, classroom, term, reportCards: [card] }) => card ? [{
      enrollmentId: id, classroom: classroom.name, term: term.name, session: term.session.name,
      version: card.version, issuedAt: card.issuedAt,
      recipients: eligible.map(({ role, userId, email }) => {
        const notice = card.notifications.find((notice) => notice.recipientUserId === userId && notice.outbox.recipientEmail === email);
        const outbox = notice?.outbox;
        const addressSuppressed = suppressed.has(email);
        const status = !outbox && addressSuppressed ? "SUPPRESSED" : deliveryStatus(outbox, notice?.cancelledAt);
        return {
          role, status, addressSuppressed, updatedAt: status === "CANCELLED" ? notice?.cancelledAt ?? null : outbox?.updatedAt ?? null,
          canCancel: !notice?.cancelledAt && (outbox?.status === "PENDING" || outbox?.status === "FAILED"),
          canResend: !addressSuppressed && status !== "SUPPRESSED" && status !== "QUEUED" && status !== "RETRYING" &&
            (!outbox || now >= outbox.createdAt.getTime() + SEND_COOLDOWN_MS),
        };
      }),
    }] : []);
  }, "RepeatableRead");
}

async function currentNoticeRecipient(db: TenantTransaction, actor: ResultActor, studentId: string, enrollmentId: string,
  version: number, role: RecipientRole) {
  const { schoolId } = actor;
  await requireActiveAcademicAdmin(db, actor);
  const enrollment = requireAcademicRecord(await db.academicEnrollment.findFirst({
    where: { schoolId, id: enrollmentId, studentId }, select: { termId: true },
  }));
  // Issuance takes the same term lock, keeping the selected official version current through the action.
  requireAcademicRecord(await new AcademicPeriodRepository(db, schoolId).lockTerm(enrollment.termId));
  const { student, reportCards: [card] } = requireAcademicRecord(await db.academicEnrollment.findFirst({
    where: { schoolId, id: enrollmentId, studentId }, select: { student: { select: studentRecipientFields },
      reportCards: { take: 1, orderBy: { version: "desc" }, select: { version: true } } },
  }));
  if (requireAcademicRecord(card ?? null).version !== version) {
    throw new ConflictError({ message: "A newer card was issued. Refresh the notification list." });
  }
  return requireAcademicRecord(recipients(student).find((recipient) => recipient.role === role) ?? null);
}

export function cancelReportCardNotice(actor: ResultActor, studentId: string, enrollmentId: string, version: number, role: RecipientRole) {
  const { schoolId } = actor;
  return writeAcademicRecord(schoolId, async (db) => {
    const recipient = await currentNoticeRecipient(db, actor, studentId, enrollmentId, version, role);
    const notice = requireAcademicRecord(await db.academicReportCardNotification.findFirst({
      where: { schoolId, enrollmentId, cardVersion: version, recipientUserId: recipient.userId, outbox: { recipientEmail: recipient.email } },
      orderBy: { attempt: "desc" }, select: { outboxMessageId: true, attempt: true, cancelledAt: true },
    }));
    await lockReportNoticeDelivery(db, notice.outboxMessageId);
    const outbox = requireAcademicRecord(await db.emailOutboxMessage.findFirst({
      where: { schoolId, id: notice.outboxMessageId }, select: { status: true },
    }));
    if (notice.cancelledAt) return { cancelled: true };
    if (outbox.status !== "PENDING" && outbox.status !== "FAILED") {
      throw new ConflictError({ message: "The email worker has already started or finished delivery." });
    }
    await db.academicReportCardNotification.updateMany({ where: { schoolId, outboxMessageId: notice.outboxMessageId },
      data: { cancelledAt: new Date() } });
    await auditAcademicAction(db, actor, "academic.report_card_notification_cancelled", "ENROLLMENT", enrollmentId,
      { version, recipientRole: role, recipientUserId: recipient.userId, attempt: notice.attempt });
    return { cancelled: true };
  });
}

export function resendReportCardNotice(actor: ResultActor, studentId: string, enrollmentId: string, version: number, role: RecipientRole) {
  const { schoolId } = actor;
  return writeAcademicRecord(schoolId, async (db) => {
    const recipient = await currentNoticeRecipient(db, actor, studentId, enrollmentId, version, role);
    const suppressed = await suppressedAddresses(db, schoolId, [recipient.email]);
    if (suppressed.has(recipient.email)) throw new ConflictError({ message: "Delivery to the verified address is suppressed." });

    const previous = await db.academicReportCardNotification.findFirst({
      where: { schoolId, enrollmentId, cardVersion: version, recipientUserId: recipient.userId },
      orderBy: { attempt: "desc" }, select: { attempt: true, cancelledAt: true, outbox: { select: deliveryFields } },
    });
    if (previous?.outbox.recipientEmail === recipient.email) {
      const status = deliveryStatus(previous.outbox, previous.cancelledAt);
      if (status === "QUEUED" || status === "RETRYING") throw new ConflictError({ message: "A notice is already queued for this recipient." });
      const remaining = previous.outbox.createdAt.getTime() + SEND_COOLDOWN_MS - Date.now();
      if (remaining > 0) throw new RateLimitedError(Math.ceil(remaining / 1_000));
    }
    const attempt = (previous?.attempt ?? 0) + 1;
    await queueNotices(db, schoolId, [{ enrollmentId, version, recipient, attempt }]);
    await auditAcademicAction(db, actor, "academic.report_card_notification_resent", "ENROLLMENT", enrollmentId,
      { version, recipientRole: role, recipientUserId: recipient.userId, attempt });
    return { queued: true };
  });
}

export async function reportCardDeliveryBlock(message: { schoolId: string | null; userId: string | null; id: string; recipientEmail: string }) {
  const { schoolId } = message;
  if (!schoolId || !message.userId) return "REPORT_CARD_RECIPIENT_UNAVAILABLE";
  return withTenantTransaction(schoolId, async (db) => {
    const notice = await db.academicReportCardNotification.findUnique({
      where: { schoolId_outboxMessageId: { schoolId, outboxMessageId: message.id } }, select: {
        recipientUserId: true, cancelledAt: true, card: { select: { enrollment: { select: {
          school: { select: { status: true } }, student: { select: studentRecipientFields },
        } } } },
      },
    });
    if (notice?.cancelledAt) return "REPORT_CARD_NOTICE_CANCELLED";
    const enrollment = notice?.card.enrollment;
    if (!enrollment || enrollment.school.status !== "ACTIVE" || notice?.recipientUserId !== message.userId ||
      !recipients(enrollment.student).some(({ userId, email }) => userId === message.userId && email === message.recipientEmail)) {
      return "REPORT_CARD_RECIPIENT_UNAVAILABLE";
    }
    const suppressed = await suppressedAddresses(db, schoolId, [message.recipientEmail]);
    return suppressed.has(message.recipientEmail) ? "REPORT_CARD_RECIPIENT_SUPPRESSED" : null;
  }, "RepeatableRead");
}
