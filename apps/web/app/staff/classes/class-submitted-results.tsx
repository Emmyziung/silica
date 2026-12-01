import Link from "next/link";
import { useCallback } from "react";
import { all, entryPath, studentName } from "../staff-api";
import type { ClassSubject, Result, Student, Subject } from "../staff-api";
import { ErrorNotice, Notice, ResultStatus, useResource } from "../staff-ui";

type QueueItem = Result & { id: string; offeringId: string; studentId: string; enrollmentId: string };

export function ClassSubmittedResults({ termId, offerings, subjects }: { termId: string; offerings: ClassSubject[]; subjects: Subject[] }) {
  const load = useCallback(async () => {
    const [results, students] = await Promise.all([all<QueueItem>(`${entryPath(termId)}/queue`), all<Student>("academic/students?includeArchived=true")]);
    return { results, students };
  }, [termId]);
  const { data, error } = useResource(load);
  const offeringById = new Map(offerings.map((offering) => [offering.id, offering]));
  const displayed = data?.results.filter(({ offeringId, status }) => offeringById.has(offeringId) && status !== "DRAFT");
  const students = new Map(data?.students.map((student) => [student.id, studentName(student)]));
  const names = new Map(subjects.map((subject) => [subject.id, subject.name]));

  return <section className="staff-panel staff-stack">
    <h2>Submitted results</h2>
    <ErrorNotice error={error} />
    {displayed?.length === 0 && <Notice>Teachers haven’t submitted results for this class yet.</Notice>}
    {displayed && <ul className="staff-list">{displayed.map((result) => <li className="staff-list-row" key={result.id}>
      <div><strong>{students.get(result.studentId) ?? "Student"}</strong><p>{names.get(offeringById.get(result.offeringId)!.subjectId) ?? "Subject"}</p></div>
      <div className="staff-actions"><ResultStatus result={result} /><Link className="staff-button staff-button-secondary" href={`/staff/results/${result.offeringId}/${result.enrollmentId}`}>Open result</Link></div>
    </li>)}</ul>}
  </section>;
}
