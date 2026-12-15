import Link from "next/link";
import { notFound } from "next/navigation";
import { invalid, uuid } from "../server/action-support";
import { read } from "../server/express";
import { pageData, requireIdentity } from "../server/session";
import { type IssuedCard } from "./card-api";
import { reportCardPdfResponse } from "./card-pdf-download";
import { PrintButton } from "./print-button";
import { ReportCardDocument } from "./report-card-document";
import styles from "./report-card.module.css";

type Card = IssuedCard & { logo?: string };
type FamilyPortal = "parent" | "student";

function validVersion(version: unknown): version is string {
  return typeof version === "string" && /^[1-9]\d{0,9}$/u.test(version);
}

export async function FamilyCard({ portal, base, enrollmentId, version, back }: {
  portal: FamilyPortal; base: string; enrollmentId: string; version: string | undefined; back: string;
}) {
  const card = await pageData(portal, async () => {
    await requireIdentity(portal);
    if (version !== undefined && !validVersion(version)) notFound();
    const path = base + "/" + uuid(enrollmentId);
    if (!version && portal === "student") notFound();
    return read<Card>(version ? path + "/versions/" + version : path);
  });
  return <main className="staff-content staff-page staff-stack" data-report-print>
    <div className={styles.toolbar}>
      <Link prefetch={false} className="staff-back" href={back}>{portal === "parent" ? "Parent results" : "Student results"}</Link>
      <div className="staff-actions">
        <a className="staff-button staff-button-secondary" href={enrollmentId + "/pdf?version=" + card.version}>Download PDF</a>
        <PrintButton label="Print report card" />
      </div>
    </div>
    <ReportCardDocument snapshot={card.snapshot} issue={card} logo={card.logo} />
  </main>;
}

export function familyCardPdf(base: () => string, enrollmentId: string, request: Request) {
  return reportCardPdfResponse("student-report-card.pdf", async () => {
    const version = new URL(request.url).searchParams.get("version");
    if (!validVersion(version)) invalid("Choose an issued report card before downloading.");
    return [await read<Card>(base() + "/" + uuid(enrollmentId) + "/versions/" + version + "?download=pdf")];
  });
}
