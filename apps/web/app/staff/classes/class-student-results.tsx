import Link from "next/link";
import { buttonVariants } from "../../../components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../components/ui/table";
import { reportCardsHref } from "../../report-cards/card-api";
import { read } from "../../server/express";
import { approveReport, rejectReport, submitReport } from "../../server/report-actions";
import { pageData } from "../../server/session";
import { ActionButton } from "../action-button";
import { studentName } from "../staff-api";
import { Notice } from "../staff-ui";
import { resultTermContext } from "../result-term";
import { resultHref } from "../result-navigation";
import { ClassBreadcrumb } from "./class-breadcrumb";
import { ReportRejectionForm } from "./report-rejection-form";
import { reportClassPath, reportStatusLabel, type StudentReport } from "./report-api";

export async function ClassStudentResults({ classId, enrollmentId, selectedTerm }: { classId: string; enrollmentId: string; selectedTerm?: string | undefined }) {
  const { identity, term } = await resultTermContext(selectedTerm);
  if (!term) return <Notice>Activate a term to open results.</Notice>;
  const path = `${reportClassPath(term.id, classId)}/${encodeURIComponent(enrollmentId)}`;
  const report = await pageData("staff", () => read<StudentReport>(path));
  const { classroom, version, subjects, status, canApprove, canSend, rejection, submittedCount, subjectCount } = report;
  const admin = identity.role === "SCHOOL_ADMIN";
  const name = studentName(report.student);
  const returned = new Set(rejection?.offeringIds);
  const reject = rejectReport.bind(null, term.id, classId, enrollmentId, version);

  return <div className="class-detail">
    <ClassBreadcrumb classroom={classroom} student={name} admin={admin} termId={selectedTerm} />
    <header className="class-review-heading">
      <h1>{name}</h1><p>{term.name} results{report.endedAt && " · Previous enrollment"}</p>
    </header>
    <div className="class-review-actions">
      <span className="staff-tag">{reportStatusLabel[status]}</span>
      {(admin || report.hasIssuedCard) && <Link className={buttonVariants({ variant: "outline" })} prefetch={false}
        href={reportCardsHref(term.id, classId, { enrollment: enrollmentId })}>Open report card</Link>}
      {canSend && <ActionButton invoke={submitReport.bind(null, term.id, classId, enrollmentId, version)}
        label="Send to admin" pendingLabel="Sending…" className={buttonVariants()} reviewVersion={version} />}
      {canApprove && <ActionButton invoke={approveReport.bind(null, term.id, classId, enrollmentId, version)}
        label="Approve report" pendingLabel="Approving…" className={buttonVariants()} reviewVersion={version} />}
      {admin && <Link className={buttonVariants({ variant: "outline" })} href={resultHref("/staff/results/audit", term.id,
        { entityType: "ENROLLMENT", entityId: enrollmentId })}>Report audit history</Link>}
    </div>
    {!admin && status === "COLLECTING" && <Notice>
      {submittedCount} of {subjectCount} subjects have submitted marks. You can send the report when they are all in.
    </Notice>}
    {rejection && <Notice kind="error">{rejection.reason}</Notice>}
    <div className="class-review-table">
      <Table aria-label="Student subject results">
        <TableHeader><TableRow>
          <TableHead scope="col">Subject</TableHead>
          <TableHead scope="col">Mark</TableHead>
          <TableHead scope="col">Grade</TableHead>
          <TableHead scope="col">Status</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {subjects.length === 0 && <TableRow><TableCell colSpan={4}>There are no subjects for this report.</TableCell></TableRow>}
          {subjects.map(({ offeringId, name: subject, submitted, mark, grade, published, canPublish }) => <TableRow key={offeringId}>
            <th scope="row">{(submitted || published || returned.has(offeringId)) ? <Link prefetch={false} className="class-review-student"
              href={resultHref(`/staff/results/${offeringId}/${enrollmentId}`, term.id)}>{subject}</Link> : subject}</th>
            <TableCell>{mark ?? "—"}</TableCell>
            <TableCell>{grade ?? "—"}</TableCell>
            <TableCell>{returned.has(offeringId) ? (submitted ? "Correction submitted" : "Correction requested") :
              canPublish ? <Link prefetch={false} className="class-review-student"
                href={resultHref(`/staff/results/${offeringId}/${enrollmentId}`, term.id)}>Publish subject</Link> :
                published ? "Published" : submitted ? "Submitted" : admin && status === "REJECTED" ? "—" : "Waiting for marks"}</TableCell>
          </TableRow>)}
        </TableBody>
      </Table>
    </div>
    {canApprove && <ReportRejectionForm reject={reject} subjects={subjects} version={version} />}
  </div>;
}
