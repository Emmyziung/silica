import Badge from "lucide-react/icons/badge";
import Check from "lucide-react/icons/check";
import X from "lucide-react/icons/x";
import Link from "next/link";
import { Button, buttonVariants } from "../../../components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../components/ui/table";
import { approveAllReports } from "../../server/report-actions";
import { ActionButton } from "../action-button";
import { studentName } from "../staff-api";
import { PageControls } from "../staff-ui";
import { reportStatusLabel, type ClassReports, type ReportStatus } from "./report-api";
import { resultHref } from "../result-navigation";

function ReviewBadge({ status }: { status: ReportStatus }) {
  if (status !== "APPROVED" && status !== "REJECTED") return <span className="sr-only">{reportStatusLabel[status]}</span>;
  return <span className="class-approved-icon" data-status={status} role="img" aria-label={reportStatusLabel[status]}>
    <Badge aria-hidden="true" fill="currentColor" />
    {status === "APPROVED" ? <Check aria-hidden="true" strokeWidth={3.25} /> : <X aria-hidden="true" strokeWidth={3.25} />}
  </span>;
}

export function ClassResultsSheet({ data, termId, admin, selectedTerm }: { data: ClassReports; termId: string; admin: boolean; selectedTerm?: string | undefined }) {
  const { classroom, reports, approvalVersion, approvableCount, page, pageSize, total } = data;
  const href = `/staff/classes/${classroom.id}`;
  return <>
    {admin && approvalVersion && approvableCount > 0 && <div className="class-review-actions">
      <ActionButton invoke={approveAllReports.bind(null, termId, classroom.id, approvalVersion)} pendingLabel="Approving…"
        label={`Approve all (${approvableCount})`} className={buttonVariants()} reviewVersion={approvalVersion} />
    </div>}
    <div className="class-review-table class-review-roster">
      <Table aria-label="Class results">
        <TableHeader><TableRow>
          <TableHead scope="col">Name</TableHead>
          <TableHead scope="col">Percent</TableHead>
          <TableHead scope="col">Position</TableHead>
          <TableHead scope="col">{admin ? "Approved" : "Status"}</TableHead>
          <TableHead scope="col"><span className="sr-only">Open student result</span></TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {reports.length === 0 && <TableRow><TableCell colSpan={5}>
            {admin ? "No student reports have been sent for review." : "No students are enrolled in this class."}
          </TableCell></TableRow>}
          {reports.map(({ enrollmentId, student, endedAt, percent, position, status, subjectCount, submittedCount }) => {
            const name = studentName(student);
            const result = resultHref(`${href}/students/${enrollmentId}`, selectedTerm);
            return <TableRow key={enrollmentId}>
              <th scope="row">
                <Link prefetch={false} href={result} className="class-review-student">{name}</Link>
                {endedAt && <small>Previous enrollment</small>}
              </th>
              <TableCell>{percent === null ? "—" : `${percent}%`}</TableCell>
              <TableCell>{position ?? "—"}</TableCell>
              <TableCell>{admin ? <ReviewBadge status={status} /> : <>
                {reportStatusLabel[status]}
                {status === "COLLECTING" && <small className="block">{submittedCount} of {subjectCount} submitted</small>}
              </>}</TableCell>
              <TableCell className="text-right">
                <Button asChild variant="outline" size="sm">
                  <Link prefetch={false} href={result} aria-label={`View result for ${name}`}>View result</Link>
                </Button>
              </TableCell>
            </TableRow>;
          })}
        </TableBody>
      </Table>
    </div>
    <PageControls page={page} pageSize={pageSize} total={total} pageHref={(number) => resultHref(href, selectedTerm, { page: String(number) })} />
  </>;
}
