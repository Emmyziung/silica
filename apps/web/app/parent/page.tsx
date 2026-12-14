import { notFound } from "next/navigation";
import Link from "next/link";
import { read } from "../server/express";
import { pageData, requireIdentity } from "../server/session";
import { SignOutButton } from "../sign-out-button";
import { studentName } from "../staff/staff-api";
import type { Student } from "../staff/staff-api";
import { Notice } from "../staff/staff-ui";
import { ChildPicker } from "./child-picker";
import { guardianCardPath, type GuardianCard } from "../report-cards/card-api";

type PublishedResult = { id: string; subject: string; classroom: string; term: string; version: number; total: number; grade: string };

export default async function ParentResults({ searchParams }: { searchParams: Promise<{ student?: string }> }) {
  const { student } = await searchParams;
  const { students, selected, results, cards } = await pageData("parent", async () => {
    await requireIdentity("parent");
    const students = await read<Student[]>("guardian/students");
    const selected = student ? students.find(({ id }) => id === student) : students[0];
    if (student && !selected) notFound();
    if (!selected) return { students, selected, results: [], cards: [] };
    const [{ results }, cards] = await Promise.all([
      read<{ results: PublishedResult[] }>("guardian/students/" + selected.id + "/results"),
      read<GuardianCard[]>(guardianCardPath(selected.id)),
    ]);
    return { students, selected, results, cards };
  });

  return <main className="staff-content staff-stack staff-page">
    <header className="staff-page-heading"><h1>Parent results</h1><SignOutButton portal="parent" /></header>
    {students.length === 0 && <Notice>Your school hasn’t linked any students to this account yet.</Notice>}
    {selected && <section className="staff-panel staff-stack">
      <ChildPicker student={selected.id} children={students.map((child) => ({ id: child.id, name: studentName(child) }))} />
      {cards.length > 0 && <>
        <h2>Report cards</h2>
        <ul className="staff-list">{cards.map(({ enrollmentId, term, session, classroom }) => <li key={enrollmentId} className="staff-list-row">
          <div><strong>{term}</strong><p>{session} · {classroom}</p></div>
          <Link prefetch={false} className="staff-button staff-button-secondary"
            href={`/parent/report-cards/${selected.id}/${enrollmentId}`}>View report card</Link>
        </li>)}</ul>
      </>}
      <h2>Published results</h2>
      {results.length === 0 && <Notice>The school has yet to publish results for this student.</Notice>}
      <ul className="staff-list">{results.map(({ id, subject, classroom, term, grade, total }) => <li className="staff-list-row" key={id}>
        <div><strong>{subject}</strong><p>{classroom} · {term}</p></div><span className="staff-tag">{total} / 100 · {grade}</span>
      </li>)}</ul>
    </section>}
  </main>;
}
