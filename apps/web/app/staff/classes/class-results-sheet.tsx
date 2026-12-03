import Badge from "lucide-react/icons/badge";
import Check from "lucide-react/icons/check";
import Link from "next/link";
import { Button } from "../../../components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../components/ui/table";
import { all } from "../../server/express";
import { pageData } from "../../server/session";
import { entryPath, studentName, termPath } from "../staff-api";
import type { Classroom, ClassSubject, Enrollment, Result, Student, Term } from "../staff-api";
import { excludedEnrollments } from "./optional-enrollments";

type SubjectResultStatus = Pick<Result, "status"> & { enrollmentId: string; offeringId: string };

export async function ClassResultsSheet({ classroom, term, offerings }: {
  classroom: Classroom; term: Term; offerings: ClassSubject[];
}) {
  const [enrollments, students, results, excluded] = await pageData("staff", () => Promise.all([
    all<Enrollment>(`${termPath(term.id)}/enrollments?classId=${classroom.id}`),
    all<Student>("academic/students?includeArchived=true"),
    offerings.length ? all<SubjectResultStatus>(`${entryPath(term.id)}/queue`) : [],
    excludedEnrollments(term.id, offerings),
  ]));
  const studentsById = new Map(students.map((student) => [student.id, student]));
  const enrollmentIds = new Set(enrollments.map(({ id }) => id));
  const offeringIds = new Set(offerings.map(({ id }) => id));
  const subjectStatuses = new Map<string, Map<string, Result["status"]>>();
  for (const { enrollmentId, offeringId, status } of results) {
    if (!enrollmentIds.has(enrollmentId) || !offeringIds.has(offeringId)) continue;
    const statuses = subjectStatuses.get(enrollmentId) ?? new Map<string, Result["status"]>();
    statuses.set(offeringId, status);
    subjectStatuses.set(enrollmentId, statuses);
  }
  const rows = enrollments.flatMap(({ id, studentId, endedAt }) => {
    const student = studentsById.get(studentId);
    const statuses = subjectStatuses.get(id);
    if (!student || (endedAt && ![...(statuses?.values() ?? [])].some((status) => status !== "DRAFT"))) return [];
    const included = offerings.filter(({ id: offeringId }) => !excluded.get(offeringId)?.has(id));
    const approved = !endedAt && included.length > 0 && included.every(({ id: offeringId }) => {
      const status = statuses?.get(offeringId);
      return status === "APPROVED" || status === "PUBLISHED";
    });
    return [{ id, name: studentName(student), endedAt, approved }];
  }).sort((a, b) => a.name.localeCompare(b.name));

  return <div className="class-review-table class-review-roster">
    <Table aria-label="Class results">
      <TableHeader><TableRow>
        <TableHead scope="col">Name</TableHead>
        <TableHead scope="col">Percent</TableHead>
        <TableHead scope="col">Position</TableHead>
        <TableHead scope="col">Approved</TableHead>
        <TableHead scope="col"><span className="sr-only">Open student result</span></TableHead>
      </TableRow></TableHeader>
      <TableBody>
        {rows.length === 0 && <TableRow><TableCell colSpan={5}>No students are enrolled in this class.</TableCell></TableRow>}
        {rows.map(({ id, name, endedAt, approved }) => {
          const href = `/staff/classes/${classroom.id}/students/${id}`;
          return <TableRow key={id}>
            <th scope="row">
              <Link prefetch={false} href={href} className="class-review-student">{name}</Link>
              {endedAt && <small>Previous enrollment</small>}
            </th>
            <TableCell><span aria-hidden="true">—</span><span className="sr-only">Percent unavailable</span></TableCell>
            <TableCell><span aria-hidden="true">—</span><span className="sr-only">Position unavailable</span></TableCell>
            <TableCell>{approved ? <span className="class-approved-icon" role="img" aria-label="All applicable subjects approved">
              <Badge aria-hidden="true" fill="currentColor" />
              <Check aria-hidden="true" strokeWidth={3.25} />
            </span> : <span className="sr-only">No approval recorded</span>}</TableCell>
            <TableCell className="text-right">
              <Button asChild variant="outline" size="sm">
                <Link prefetch={false} href={href} aria-label={`View result for ${name}`}>View result</Link>
              </Button>
            </TableCell>
          </TableRow>;
        })}
      </TableBody>
    </Table>
  </div>;
}
