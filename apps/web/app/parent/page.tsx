"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { read, studentName, write, StaffApiError } from "../staff/staff-api";
import type { Student } from "../staff/staff-api";
import { ErrorNotice, Notice, useResource } from "../staff/staff-ui";

const loadChildren = () => read<Student[]>("guardian/students", false);
type PublishedResult = { id: string; subject: string; classroom: string; term: string; version: number; total: number; grade: string };

export default function ParentResults() {
  const router = useRouter();
  const { data: children, error } = useResource(loadChildren);
  const [selectedChild, selectChild] = useState("");
  const [failure, setFailure] = useState<unknown>();
  const child = children?.find(({ id }) => id === selectedChild) ?? children?.[0];
  useEffect(() => { if (error instanceof StaffApiError && error.status === 401) router.replace("/parent/sign-in"); }, [error, router]);

  async function signOut() {
    try { await write("auth/logout", "POST", {}); router.replace("/parent/sign-in"); }
    catch (problem) { setFailure(problem); }
  }

  return <main className="staff-content staff-stack staff-page">
    <header className="staff-page-heading"><h1>Parent results</h1>{children && <button className="staff-button staff-button-secondary" onClick={() => void signOut()}>Sign out</button>}</header>
    <ErrorNotice error={failure ?? error} />
    {error instanceof StaffApiError && error.status === 403 && <Link href="/parent/sign-in">Go to parent sign-in</Link>}
    {!children && !error && <Notice>Loading your children…</Notice>}
    {children?.length === 0 && <Notice>Your school hasn’t linked any students to this account yet.</Notice>}
    {child && children && <section className="staff-panel staff-stack">
      <label>Child<select value={child.id} onChange={(event) => selectChild(event.target.value)}>
        {children.map((student) => <option key={student.id} value={student.id}>{studentName(student)}</option>)}
      </select></label>
      <ChildResults key={child.id} id={child.id} />
    </section>}
  </main>;
}

function ChildResults({ id }: { id: string }) {
  const load = useCallback(() => read<{ results: PublishedResult[] }>(`guardian/students/${id}/results`, false), [id]);
  const { data, error } = useResource(load);
  return <>
    <h2>Published results</h2>
    <ErrorNotice error={error} />
    {!data && !error && <Notice>Loading results…</Notice>}
    {data?.results.length === 0 && <Notice>The school has yet to publish results for this student.</Notice>}
    <ul className="staff-list">{data?.results.map(({ id: key, subject, classroom, term, grade, total }) => <li className="staff-list-row" key={key}>
      <div><strong>{subject}</strong><p>{classroom} · {term}</p></div><span className="staff-tag">{total} / 100 · {grade}</span>
    </li>)}</ul>
  </>;
}
