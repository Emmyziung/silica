import Link from "next/link";
import { buttonVariants } from "../../../components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../components/ui/table";
import { read } from "../../server/express";
import { approveReport, rejectReport, submitReport } from "../../server/report-actions";
import { pageData, staffContext } from "../../server/session";
import { ActionButton } from "../action-button";
import { studentName } from "../staff-api";
import { Notice } from "../staff-ui";
import { ClassBreadcrumb } from "./class-breadcrumb";
import { ReportRejectionForm } from "./report-rejection-form";
import { reportClassPath, reportStatusLabel, type StudentReport } from "./report-api";

export async function ClassStudentResults({ classId, enrollmentId }: { classId: string; enrollmentId: string }) {
  const { identity, term } = await pageData("staff", staffContext);
  if (!term) return <Notice>Activate a term to open results.</Notice>;
  const path = `${reportClassPath(term.id, classId)}/${encodeURIComponent(enrollmentId)}`;
  const report = await pageData("staff", () => read<StudentReport>(path));
  const { classroom, version, subjects, status, canApprove, canSend, rejection, submittedCount, subjectCount } = report;
  const admin = identity.role === "SCHOOL_ADMIN";
  const name = studentName(report.student);
  const returned = new Set(rejection?.offeringIds);
  const reject = rejectReport.bind(null, term.id, classId, enrollmentId, version);

  return <div className="class-detail">
    <ClassBreadcrumb classroom={classroom} student={name} admin={admin} />
    <header className="class-review-heading">
      <h1>{name}</h1><p>{term.name} results{report.endedAt && " · Previous enrollment"}</p>
    </header>
    <div className="class-review-actions">
      <span className="staff-tag">{reportStatusLabel[status]}</span>
      {canSend && <ActionButton invoke={submitReport.bind(null, term.id, classId, enrollmentId, version)}
        label="Send to admin" pendingLabel="Sending…" className={buttonVariants()} />}
      {canApprove && <ActionButton invoke={approveReport.bind(null, term.id, classId, enrollmentId, version)}
        label="Approve report" pendingLabel="Approving…" className={buttonVariants()} />}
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
            <th scope="row">{submitted && !report.endedAt ? <Link prefetch={false} className="class-review-student"
              href={`/staff/results/${offeringId}/${enrollmentId}`}>{subject}</Link> : subject}</th>
            <TableCell>{mark ?? "—"}</TableCell>
            <TableCell>{grade ?? "—"}</TableCell>
            <TableCell>{returned.has(offeringId) ? (submitted ? "Correction submitted" : "Correction requested") :
              canPublish && !report.endedAt ? <Link prefetch={false} className="class-review-student"
                href={`/staff/results/${offeringId}/${enrollmentId}`}>Publish subject</Link> :
                published ? "Published" : submitted ? "Submitted" : admin && status === "REJECTED" ? "—" : "Waiting for marks"}</TableCell>
          </TableRow>)}
        </TableBody>
      </Table>
    </div>
    {canApprove && <ReportRejectionForm reject={reject} subjects={subjects} />}
  </div>;
}
