import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonVariants } from "../../../components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../components/ui/table";
import { all, PortalError, read } from "../../server/express";
import { pageData, staffContext } from "../../server/session";
import { transitionResult } from "../../server/staff-actions";
import { ActionButton } from "../action-button";
import { entryPath, studentName, termPath } from "../staff-api";
import type { Classroom, ClassSubject, Enrollment, Result, Student, Subject } from "../staff-api";
import { Notice, ResultStatus } from "../staff-ui";
import { ClassBreadcrumb } from "./class-breadcrumb";
import { excludedEnrollments } from "./optional-enrollments";

function readSubjectResult(termId: string, offeringId: string, enrollmentId: string) {
  return read<Result>(`${entryPath(termId)}/offerings/${offeringId}/results/${enrollmentId}`).catch((error: unknown) => {
    if (error instanceof PortalError && error.status === 404) return null;
    throw error;
  });
}

export async function ClassStudentResults({ classId, enrollmentId }: { classId: string; enrollmentId: string }) {
  const { identity, term } = await pageData("staff", staffContext);
  if (identity.role !== "SCHOOL_ADMIN") notFound();
  if (!term) return <Notice>Activate a term to open results.</Notice>;

  const path = termPath(term.id);
  const [classroom, enrollment] = await pageData("staff", () => Promise.all([
    read<Classroom>(`academic/classes/${encodeURIComponent(classId)}`),
    read<Enrollment>(`${path}/enrollments/${encodeURIComponent(enrollmentId)}`),
  ]));
  if (enrollment.classId !== classroom.id) notFound();

  const [student, subjects, offerings] = await pageData("staff", () => Promise.all([
    read<Student>(`academic/students/${enrollment.studentId}`),
    all<Subject>("academic/subjects?includeArchived=true"),
    all<ClassSubject>(`${path}/subject-offerings?classId=${classroom.id}`),
  ]));
  const names = new Map(subjects.map(({ id, name }) => [id, name]));
  const rows = await pageData("staff", async () => {
    const excluded = await excludedEnrollments(term.id, offerings);
    const included = offerings.filter(({ id }) => !excluded.get(id)?.has(enrollment.id));
    const results = await Promise.all(included.map(async ({ id, subjectId, optional }) => ({
      id, name: names.get(subjectId) ?? "Subject", optional, result: await readSubjectResult(term.id, id, enrollment.id),
    })));
    return results.filter(({ optional, result }) => !enrollment.endedAt || !optional || result)
      .sort((a, b) => a.name.localeCompare(b.name));
  });
  const name = studentName(student);

  return <div className="class-detail">
    <ClassBreadcrumb classroom={classroom} student={name} />
    <header className="class-review-heading">
      <h1>{name}</h1><p>{term.name} results{enrollment.endedAt && " · Previous enrollment"}</p>
    </header>
    <div className="class-review-table">
      <Table aria-label="Student subject results">
        <TableHeader><TableRow>
          <TableHead scope="col">Subject</TableHead>
          <TableHead scope="col">Mark</TableHead>
          <TableHead scope="col">Grade</TableHead>
          <TableHead scope="col">Status</TableHead>
          <TableHead scope="col"><span className="sr-only">Subject actions</span></TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {rows.length === 0 && <TableRow><TableCell colSpan={5}>There are no subject results to show.</TableCell></TableRow>}
          {rows.map(({ id, name: subject, result }) => <TableRow key={id}>
              <th scope="row">{result && !enrollment.endedAt ? <Link prefetch={false} className="class-review-student"
                href={`/staff/results/${id}/${enrollment.id}`}>{subject}</Link> : subject}</th>
              <TableCell>{result?.total ?? "—"}</TableCell>
              <TableCell>{result?.grade ?? "—"}</TableCell>
              <TableCell><ResultStatus result={result} /></TableCell>
              <TableCell className="text-right">
                {!enrollment.endedAt && result?.status === "SUBMITTED" && (
                  result.classReviewRequired && !result.classSignedOffAt ? <small>Awaiting class teacher sign-off</small> :
                    <ActionButton invoke={transitionResult.bind(null, term.id, id, enrollment.id, "approve", result.revision)}
                      label="Approve subject" pendingLabel="Approving…" className={buttonVariants({ size: "sm" })} />
                )}
              </TableCell>
            </TableRow>)}
        </TableBody>
      </Table>
    </div>
  </div>;
}
