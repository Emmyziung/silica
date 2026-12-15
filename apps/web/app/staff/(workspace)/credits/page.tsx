import Link from "next/link";
import { all, read } from "../../../server/express";
import { pageData, staffContext } from "../../../server/session";
import { allocateCredit } from "../../../server/staff-actions";
import { ActionButton } from "../../action-button";
import { studentName, termPath } from "../../staff-api";
import type { Classroom, Enrollment, Student } from "../../staff-api";
import { Notice } from "../../staff-ui";

type Credit = { studentId: string; usedAt: string | null };
type Balance = { purchased: number; activated: number; used: number; available: number };

export default async function CreditsPage({ searchParams }: { searchParams: Promise<{ coverage?: string }> }) {
  const { identity, term } = await pageData("staff", staffContext);
  if (identity.role !== "SCHOOL_ADMIN") return <Notice>Credit management is available to school administrators.</Notice>;
  if (!term) {
    const balance = await pageData("staff", () => read<Balance>("academic/credits"));
    return <><h1>Manage credits</h1><p>{balance.available} available school credits</p><Link href="/staff/billing">Buy credits and view billing</Link>
      <Notice>Activate a term to allocate credits to students.</Notice></>;
  }
  const path = termPath(term.id);
  const [classrooms, students, placements, allocations, balance] = await pageData("staff", () => Promise.all([
    all<Classroom>("academic/classes"), all<Student>("academic/students"), all<Enrollment>(path + "/enrollments"),
    all<Credit>(path + "/credits/students"), read<Balance>(path + "/credits"),
  ]));
  const enrollments = placements.filter(({ endedAt }) => !endedAt);
  const studentNames = new Map(students.map((student) => [student.id, studentName(student)]));
  const classNames = new Map(classrooms.map(({ id, name }) => [id, name]));
  const credits = new Map(allocations.map((credit) => [credit.studentId, credit]));
  const uncovered = enrollments.filter(({ studentId }) => !credits.has(studentId)).length;
  const missingOnly = (await searchParams).coverage === "missing";
  const visible = missingOnly ? enrollments.filter(({ studentId }) => !credits.has(studentId)) : enrollments;
  const shortfall = Math.max(0, uncovered - balance.available);

  return <div className="staff-stack staff-page">
    <header className="staff-page-heading"><div><h1>Manage credits</h1><p>{term.name}</p></div>
      <Link href="/staff/billing">Buy credits and view billing</Link>
    </header>
    <dl className="staff-metrics"><div><dt>Available school credits</dt><dd>{balance.available}</dd></div>
      <div><dt>Allocated this term</dt><dd>{balance.activated}</dd></div><div><dt>Used this term</dt><dd>{balance.used}</dd></div>
      <div><dt>Students needing credits</dt><dd>{uncovered}</dd></div></dl>
    <section className="staff-panel staff-stack">
      <h2>Student credits</h2>
      <nav className="staff-actions" aria-label="Student credit coverage">
        <Link href="/staff/credits" aria-current={!missingOnly ? "page" : undefined}>All students</Link>
        <Link href="/staff/credits?coverage=missing" aria-current={missingOnly ? "page" : undefined}>Missing credits</Link>
      </nav>
      {enrollments.length === 0 && <Notice>No students are enrolled this term.</Notice>}
      {shortfall > 0 &&
        <Notice>You need {shortfall} more {shortfall === 1 ? "credit" : "credits"} to cover every enrolled student this term.</Notice>}
      {missingOnly && enrollments.length > 0 && visible.length === 0 && <Notice>Every enrolled student has a credit.</Notice>}
      <ul className="staff-list">{visible.map(({ id, studentId, classId }) => {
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
