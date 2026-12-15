"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { actionData } from "../../server/portal-errors";
import { changeReportNotice } from "../../server/student-lifecycle-actions";
import { ErrorNotice, Notice } from "../staff-ui";

export type NoticeRecipient = "STUDENT" | "GUARDIAN";
export type DeliveryStatus = "NOT_SENT" | "QUEUED" | "RETRYING" | "SENT" | "DELIVERED" | "FAILED" | "BOUNCED" | "SUPPRESSED" | "SKIPPED" | "CANCELLED";
const labels: Record<DeliveryStatus, string> = {
  NOT_SENT: "No notice sent", QUEUED: "Queued", RETRYING: "Retry scheduled", SENT: "Accepted by email provider",
  DELIVERED: "Delivered", FAILED: "Failed", BOUNCED: "Bounced", SUPPRESSED: "Address suppressed", SKIPPED: "Recipient changed", CANCELLED: "Cancelled",
};

export function ReportNoticeStatus({ studentId, enrollmentId, version, role, status, addressSuppressed, canResend, canCancel, lastUpdated }: {
  studentId: string; enrollmentId: string; version: number; role: NoticeRecipient; status: DeliveryStatus;
  addressSuppressed: boolean; canResend: boolean; canCancel: boolean; lastUpdated: string | null;
}) {
  const router = useRouter();
  const [error, setError] = useState<unknown>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const recipient = role === "STUDENT" ? "Student" : "Parent";

  async function change(action: "resend" | "cancel") {
    setError(undefined); setMessage(""); setBusy(true);
    try {
      actionData(await changeReportNotice(studentId, enrollmentId, version, role, action));
      setMessage(action === "resend" ? "Report card notice queued." : "Report card notice cancelled.");
      router.refresh();
    } catch (problem) {
      setError(problem);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return <li className="staff-list-row">
    <div><strong>{recipient}</strong><p>{labels[status]}{lastUpdated ? " · " + lastUpdated : ""}</p>
      {(status === "SUPPRESSED" || addressSuppressed) && <p>Ask the recipient to verify a different email address.</p>}
      <ErrorNotice error={error} />
      {message && <Notice kind="success">{message}</Notice>}
    </div>
    <div className="staff-actions">
    {canResend && <button type="button" className="staff-button staff-button-secondary" disabled={busy}
      onClick={() => void change("resend")}>{status === "NOT_SENT" ? "Send notice" : "Resend notice"}</button>}
    {canCancel && <button type="button" className="staff-button staff-button-secondary" disabled={busy}
      onClick={() => void change("cancel")}>Cancel queued notice</button>}
    </div>
  </li>;
}

export function RefreshNotices() {
  const router = useRouter();
  return <button type="button" className="staff-button staff-button-secondary" onClick={() => router.refresh()}>Refresh status</button>;
}
