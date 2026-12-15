import Link from "next/link";
import { notFound } from "next/navigation";
import { read } from "../../../../../server/express";
import { pageData, staffContext } from "../../../../../server/session";
import { formatDate, studentName, type StudentProfile } from "../../../../staff-api";
import { Notice } from "../../../../staff-ui";
import { RefreshNotices, ReportNoticeStatus, type DeliveryStatus, type NoticeRecipient } from "../../../../students/report-notice-status";

type CardNotifications = {
  enrollmentId: string; classroom: string; term: string; session: string; version: number; issuedAt: string;
  recipients: { role: NoticeRecipient; status: DeliveryStatus; addressSuppressed: boolean; updatedAt: string | null; canResend: boolean; canCancel: boolean }[];
};

export default async function ReportNotificationsPage({ params }: { params: Promise<{ studentId: string }> }) {
  const { studentId } = await params;
  const { notifications, student, timezone } = await pageData("staff", async () => {
    const { identity, school } = await staffContext();
    if (identity.role !== "SCHOOL_ADMIN") notFound();
    const base = "academic/students/" + encodeURIComponent(studentId);
    const [student, notifications] = await Promise.all([
      read<StudentProfile>(base), read<CardNotifications[]>(base + "/report-notifications"),
    ]);
    return { student, notifications, timezone: school.timezone };
  });

  return <div className="staff-stack staff-page">
    <Link href="/staff/students" className="staff-back">Students</Link>
    <header className="staff-page-heading"><div><h1>Report card notifications</h1><p>{studentName(student)} · {student.admissionNumber}</p></div>
      <RefreshNotices />
    </header>
    {notifications.length === 0 && <Notice>The school has yet to issue a report card for this student.</Notice>}
    {notifications.map(({ enrollmentId, classroom, term, session, version, issuedAt, recipients }) =>
      <section className="staff-panel staff-stack" key={enrollmentId}>
        <h2>{session} · {term} · {classroom}</h2>
        <p>Version {version} · Issued {formatDate(issuedAt, timezone)}</p>
        {recipients.length === 0 ? <Notice>Link an active student or parent account with a verified email address to send a notice.</Notice> :
          <ul className="staff-list">{recipients.map(({ role, status, addressSuppressed, updatedAt, canResend, canCancel }) =>
            <ReportNoticeStatus key={role + "-" + version} studentId={student.id} enrollmentId={enrollmentId} version={version}
              role={role} status={status} addressSuppressed={addressSuppressed} canResend={canResend} canCancel={canCancel} lastUpdated={updatedAt ? formatDate(updatedAt, timezone) : null} />,
          )}</ul>}
      </section>,
    )}
  </div>;
}
