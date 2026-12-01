"use client";

import { useCallback, useState } from "react";
import { all, read, studentName, termPath, write } from "../../staff-api";
import type { Classroom, Enrollment, Student } from "../../staff-api";
import { ErrorNotice, Notice, useResource } from "../../staff-ui";
import { useStaff } from "../../staff-workspace";

type Credit = { studentId: string; usedAt: string | null };
type Balance = { purchased: number; activated: number; used: number; available: number };

export default function CreditsPage() {
  const { identity, term } = useStaff();
  if (identity.role !== "SCHOOL_ADMIN") return <Notice>Credit management is available to school administrators.</Notice>;
  return term ? <TermCredits termId={term.id} termName={term.name} /> : <><h1>Manage credits</h1><Notice>Activate a term to manage its credits.</Notice></>;
}

function TermCredits({ termId, termName }: { termId: string; termName: string }) {
  const path = termPath(termId);
  const load = useCallback(async () => {
    const [classrooms, students, enrollments, credits, balance] = await Promise.all([
      all<Classroom>("academic/classes"), all<Student>("academic/students"), all<Enrollment>(`${path}/enrollments`),
      all<Credit>(`${path}/credits/students`), read<Balance>(`${path}/credits`),
    ]);
    return { classrooms, students, enrollments: enrollments.filter(({ endedAt }) => !endedAt), credits, balance };
  }, [path]);
  const { data, error, reload } = useResource(load);
  const [failure, setFailure] = useState<unknown>();
  const [busy, setBusy] = useState<string>();
  const [message, setMessage] = useState("");

  async function allocate(studentId: string) {
    setBusy(studentId); setFailure(undefined); setMessage("");
    try { await write(`${path}/credits/students/${studentId}`, "PUT", {}); setMessage("Term credit allocated."); reload(); }
    catch (problem) { setFailure(problem); } finally { setBusy(undefined); }
  }

  const students = new Map(data?.students.map((student) => [student.id, studentName(student)]));
  const classrooms = new Map(data?.classrooms.map(({ id, name }) => [id, name]));
  const credits = new Map(data?.credits.map((credit) => [credit.studentId, credit]));

  return <div className="staff-stack staff-page">
    <header className="staff-page-heading"><div><h1>Manage credits</h1><p>{termName}</p></div></header>
    <ErrorNotice error={failure ?? error} />
    {message && <Notice kind="success">{message}</Notice>}
    {!data && !error && <Notice>Loading credits…</Notice>}
    {data && <>
      <dl className="staff-metrics"><div><dt>Available</dt><dd>{data.balance.available}</dd></div>
        <div><dt>Allocated</dt><dd>{data.balance.activated}</dd></div><div><dt>Used</dt><dd>{data.balance.used}</dd></div>
        <div><dt>Granted</dt><dd>{data.balance.purchased}</dd></div></dl>
      <section className="staff-panel staff-stack">
        <h2>Student credits</h2>
        {data.enrollments.length === 0 && <Notice>No students are enrolled this term.</Notice>}
        <ul className="staff-list">{data.enrollments.map(({ id, studentId, classId }) => {
          const credit = credits.get(studentId);
          return <li className="staff-list-row" key={id}>
            <div><strong>{students.get(studentId) ?? "Student"}</strong><p>{classrooms.get(classId)}</p></div>
            {credit ? <span className="staff-tag">{credit.usedAt ? "Credit used" : "Credit allocated"}</span> : <button type="button" className="staff-button staff-button-secondary"
              disabled={Boolean(busy) || data.balance.available === 0} onClick={() => void allocate(studentId)}>{busy === studentId ? "Allocating…" : "Allocate credit"}</button>}
          </li>;
        })}</ul>
      </section>
    </>}
  </div>;
}
