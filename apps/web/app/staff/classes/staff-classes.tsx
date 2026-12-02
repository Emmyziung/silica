"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { all, termPath, write } from "../staff-api";
import type { Classroom, Enrollment, StaffProfile, TeachingAssignment } from "../staff-api";
import { ErrorNotice, Notice, useResource } from "../staff-ui";
import { useStaff } from "../staff-workspace";
import { CreateClassDialog } from "./create-class-dialog";

export function StaffClasses() {
  const { identity } = useStaff();
  return identity.role === "SCHOOL_ADMIN" ? <ClassManagement /> : <Notice>Class setup is available to school administrators.</Notice>;
}

function ClassManagement() {
  const { term } = useStaff();
  const termId = term?.id;
  const load = useCallback(async () => {
    const path = termId ? termPath(termId) : undefined;
    const [classes, teachers, enrollments, assignments] = await Promise.all([
      all<Classroom>("academic/classes"),
      path ? all<StaffProfile>("academic/staff") : [],
      path ? all<Enrollment>(path + "/enrollments") : [],
      path ? all<TeachingAssignment>(path + "/assignments") : [],
    ]);
    const counts = new Map<string, number>();
    for (const { classId, endedAt } of enrollments) {
      if (!endedAt) counts.set(classId, (counts.get(classId) ?? 0) + 1);
    }
    const names = new Map(teachers.map(({ id, displayName }) => [id, displayName]));
    const classTeachers = new Map(assignments
      .filter(({ endedAt, subjectOfferingId }) => !endedAt && !subjectOfferingId)
      .map(({ classId, staffId }) => [classId, names.get(staffId)]));
    return { classes, teachers, counts, classTeachers };
  }, [termId]);
  const { data, error, reload } = useResource(load);
  const triedStarter = useRef(false);
  const [creating, setCreating] = useState(false);
  const [failure, setFailure] = useState<unknown>();

  useEffect(() => {
    if (data?.classes.length !== 0 || triedStarter.current) return;
    triedStarter.current = true;
    void write("academic/classes/starter", "POST", {}).then(reload, setFailure);
  }, [data, reload]);

  return <section className="class-directory">
    <header className="class-directory-heading">
      <h1>Classes</h1>
      {term && <p>{term.name}</p>}
    </header>
    <ErrorNotice error={failure ?? error} />
    {!data && !error && <Notice>Loading classes…</Notice>}
    {data && <>
      <ul className="class-grid" aria-label="Classes">
        <li><button className="class-create-tile" type="button" onClick={() => setCreating(true)}>
          <span className="class-plus" aria-hidden="true" />Create class
        </button></li>
        {data.classes.map((classroom, index) => <li key={classroom.id}>
          <Link className="class-grid-card" data-tone={index % 3} href={`/staff/classes/${classroom.id}`}>
            <div className="class-card-heading">
              <div>
                <h2>{classroom.name}</h2>
                {classroom.parallelGroup && <p>{classroom.parallelGroup}</p>}
              </div>
              <span className="class-card-arrow" aria-hidden="true">↗</span>
            </div>
            <dl className="class-card-info">
              <div><dt>Students</dt><dd>{term ? data.counts.get(classroom.id) ?? 0 : "—"}</dd></div>
              <div><dt>Class teacher</dt><dd>{data.classTeachers.get(classroom.id) ?? "Unassigned"}</dd></div>
            </dl>
          </Link>
        </li>)}
      </ul>
      {creating && <CreateClassDialog classes={data.classes} teachers={data.teachers} term={term} onClose={() => {
        setCreating(false);
        reload();
      }} />}
    </>}
  </section>;
}
