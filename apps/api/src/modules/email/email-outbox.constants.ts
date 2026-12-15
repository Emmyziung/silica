import {
  EmailOutboxKind,
  type EmailOutboxStatus,
} from "../../generated/prisma/enums.js";

export const EMAIL_OUTBOX_MAX_ATTEMPTS = 10;
export const EMAIL_OUTBOX_LEASE_MILLISECONDS = 5 * 60 * 1_000;

export const EMAIL_TEMPLATE_ALIAS = Object.freeze({
  [EmailOutboxKind.SCHOOL_EMAIL_VERIFICATION]: "school-email-verification",
  [EmailOutboxKind.SCHOOL_APPLICATION_APPROVED]: "school-application-approved",
  [EmailOutboxKind.SCHOOL_APPLICATION_REJECTED]: "school-application-rejected",
  [EmailOutboxKind.SCHOOL_REOPENING_DECISION]: "school-reopening-decision",
  [EmailOutboxKind.ACCOUNT_ACTIVATION]: "account-activation",
  [EmailOutboxKind.PASSWORD_RECOVERY]: "password-recovery",
  [EmailOutboxKind.EMAIL_CHANGE_CURRENT]: "email-change-current",
  [EmailOutboxKind.EMAIL_CHANGE_NEW]: "email-change-new",
  [EmailOutboxKind.REPORT_CARD_ISSUED]: "report-card-issued",
  [EmailOutboxKind.SECURITY_ALERT]: "security-alert",
} satisfies Record<EmailOutboxKind, string>);

export type TerminalEmailOutboxStatus = Extract<
  EmailOutboxStatus,
  "DEAD_LETTER" | "FAILED"
>;
