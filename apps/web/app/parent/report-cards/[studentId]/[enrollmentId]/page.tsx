import Link from "next/link";
import { read } from "../../../../server/express";
import { pageData, requireIdentity } from "../../../../server/session";
import { guardianCardPath, type IssuedCard } from "../../../../report-cards/card-api";
import { PrintButton } from "../../../../report-cards/print-button";
import { ReportCardDocument } from "../../../../report-cards/report-card-document";
import styles from "../../../../report-cards/report-card.module.css";

export default async function ParentReportCard({ params }: { params: Promise<{ studentId: string; enrollmentId: string }> }) {
  const { studentId, enrollmentId } = await params;
  const card = await pageData("parent", async () => {
    await requireIdentity("parent");
    return read<IssuedCard & { logo?: string }>(guardianCardPath(studentId) + "/" + encodeURIComponent(enrollmentId));
  });
  return <main className="staff-content staff-page staff-stack" data-report-print>
    <div className={styles.toolbar}>
      <Link prefetch={false} className="staff-back" href={"/parent?student=" + encodeURIComponent(studentId)}>Parent results</Link>
      <PrintButton label="Print report card" />
    </div>
    <ReportCardDocument snapshot={card.snapshot} issue={card} logo={card.logo} />
  </main>;
}
