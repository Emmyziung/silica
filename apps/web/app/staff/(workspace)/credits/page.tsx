import { all, read } from "../../../server/express";
import { pageData, staffContext } from "../../../server/session";
import { allocateCredit } from "../../../server/staff-actions";
import { ActionButton } from "../../action-button";
import { studentName, termPath } from "../../staff-api";
import type { Classroom, Enrollment, Student } from "../../staff-api";
import { Notice } from "../../staff-ui";

type Credit = { studentId: string; usedAt: string | null };
type Balance = { purchased: number; activated: number; used: number; available: number };

export default async function CreditsPage() {
  const { identity, term } = await pageData("staff", staffContext);
  if (identity.role !== "SCHOOL_ADMIN") return <Notice>Credit management is available to school administrators.</Notice>;
  if (!term) return <><h1>Manage credits</h1><Notice>Activate a term to manage its credits.</Notice></>;
  const path = termPath(term.id);
  const [classrooms, students, placements, allocations, balance] = await pageData("staff", () => Promise.all([
    all<Classroom>("academic/classes"), all<Student>("academic/students"), all<Enrollment>(path + "/enrollments"),
    all<Credit>(path + "/credits/students"), read<Balance>(path + "/credits"),
  ]));
  const enrollments = placements.filter(({ endedAt }) => !endedAt);
  const studentNames = new Map(students.map((student) => [student.id, studentName(student)]));
  const classNames = new Map(classrooms.map(({ id, name }) => [id, name]));
  const credits = new Map(allocations.map((credit) => [credit.studentId, credit]));

  return <div className="staff-stack staff-page">
    <header className="staff-page-heading"><div><h1>Manage credits</h1><p>{term.name}</p></div></header>
    <dl className="staff-metrics"><div><dt>Available</dt><dd>{balance.available}</dd></div>
      <div><dt>Allocated</dt><dd>{balance.activated}</dd></div><div><dt>Used</dt><dd>{balance.used}</dd></div>
      <div><dt>Granted</dt><dd>{balance.purchased}</dd></div></dl>
    <section className="staff-panel staff-stack">
      <h2>Student credits</h2>
      {enrollments.length === 0 && <Notice>No students are enrolled this term.</Notice>}
      {balance.available === 0 && enrollments.some(({ studentId }) => !credits.has(studentId)) &&
        <Notice>Ask your platform operator to grant more credits for this term.</Notice>}
      <ul className="staff-list">{enrollments.map(({ id, studentId, classId }) => {
        const credit = credits.get(studentId);
        return <li className="staff-list-row" key={id}>
          <div><strong>{studentNames.get(studentId) ?? "Student"}</strong><p>{classNames.get(classId)}</p></div>
          {credit ? <span className="staff-tag">{credit.usedAt ? "Credit used" : "Credit allocated"}</span> :
            <ActionButton invoke={allocateCredit.bind(null, term.id, studentId)} disabled={balance.available === 0}
              className="staff-button staff-button-secondary" label="Allocate credit" pendingLabel="Allocating…" />}
        </li>;
      })}</ul>
    </section>
  </div>;
}
