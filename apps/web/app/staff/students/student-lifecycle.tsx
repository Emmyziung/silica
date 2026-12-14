"use client";

import { useState, type FormEvent } from "react";
import { archiveStudent, transferStudent, withdrawStudent } from "../../server/student-lifecycle-actions";
import { actionData } from "../../server/portal-errors";
import { studentName, type Classroom, type Enrollment, type StudentProfile } from "../staff-api";
import { ErrorNotice, Notice } from "../staff-ui";

export type CurrentPlacement = Pick<Enrollment, "id" | "classId"> & {
  termId: string;
  termName: string;
  active: boolean;
};

export function StudentLifecycle({ student, placements, classrooms }: {
  student: StudentProfile;
  placements: CurrentPlacement[];
  classrooms: Classroom[];
}) {
  const [newClass, setNewClass] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();
  const [message, setMessage] = useState("");
  const active = placements.find(({ active }) => active);
  const name = studentName(student);

  async function run(operation: () => Promise<string>) {
    setError(undefined);
    setMessage("");
    setPending(true);
    try {
      setMessage(await operation());
    } catch (problem) {
      setError(problem);
    } finally {
      setPending(false);
    }
  }

  function transfer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const destination = classrooms.find(({ id }) => id === newClass);
    if (!active || !destination) return;
    void run(async () => {
      const { resultTransfer } = actionData(await transferStudent(active.termId, active.id, destination.id));
      setNewClass("");
      const historyOnly = resultTransfer.some(({ historyComponents }) => historyComponents.length > 0);
      return `${name} transferred to ${destination.name}.${historyOnly ? " Some marks are available only in the previous enrollment’s history." : ""}`;
    });
  }

  function withdraw(placement: CurrentPlacement) {
    if (!window.confirm(`Withdraw ${name} from ${placement.termName}? Their enrollment and result history will be retained.`)) return;
    void run(async () => {
      actionData(await withdrawStudent(placement.termId, placement.id));
      setNewClass("");
      return `${name} withdrawn from ${placement.termName}.`;
    });
  }

  function archive() {
    if (!window.confirm(`Archive ${name}’s profile? The student will no longer appear in enrollment choices.`)) return;
    void run(async () => {
      actionData(await archiveStudent(student.id));
      document.getElementById("archived-students")?.focus();
      return `${name} archived.`;
    });
  }

  return <details>
    <summary>Enrollment and archive</summary>
    <div className="staff-stack staff-form-top">
      <ErrorNotice error={error} />
      {message && <Notice kind="success">{message}</Notice>}
      {active && <form method="post" className="staff-inline-form" onSubmit={transfer}>
        <label>Transfer to<select value={newClass} required disabled={pending} onChange={(event) => setNewClass(event.target.value)}>
          <option value="">Choose another class</option>
          {classrooms.filter(({ id }) => id !== active.classId).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <button className="staff-button staff-button-secondary" disabled={pending || !newClass}>Transfer student</button>
      </form>}
      {placements.length > 0 ? <>
        <ul className="staff-list">
          {placements.map((placement) => <li className="staff-list-row" key={placement.id}>
            <span>{placement.termName} · {classrooms.find(({ id }) => id === placement.classId)?.name ?? "Archived class"}</span>
            <button type="button" className="staff-button staff-button-secondary" disabled={pending}
              onClick={() => withdraw(placement)}>Withdraw from {placement.termName}</button>
          </li>)}
        </ul>
        <p>Withdraw the student from all current terms before archiving.</p>
      </> : <div className="staff-actions">
        <button className="staff-button staff-button-secondary" type="button" disabled={pending} onClick={archive}>Archive student</button>
      </div>}
      {pending && <p role="status">Saving student changes…</p>}
    </div>
  </details>;
}
