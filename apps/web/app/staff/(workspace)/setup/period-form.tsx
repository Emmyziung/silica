"use client";

import type { FormEvent } from "react";
import { useState } from "react";

import {
  createAcademicSession,
  createAcademicTerm,
  editAcademicSession,
  editAcademicTerm,
} from "../../../server/staff-actions";
import { actionData } from "../../../server/portal-errors";
import type { AcademicSession, Term } from "../../staff-api";
import { ErrorNotice } from "../../staff-ui";
import styles from "./calendar.module.css";

type PeriodRecord = Pick<AcademicSession, "id" | "name" | "startsOn" | "endsOn">;

export function PeriodForm({ kind, record, academicSessionId, bounds, onCancel, onSaved }: {
  kind: "session" | "term";
  record?: PeriodRecord;
  academicSessionId?: string;
  bounds?: Pick<AcademicSession, "startsOn" | "endsOn">;
  onCancel: () => void;
  onSaved: (record: AcademicSession | Term) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const label = kind === "session" ? "session" : "term";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name") ?? "");
    const startsOn = String(fields.get("startsOn") ?? "");
    const endsOn = String(fields.get("endsOn") ?? "");
    setBusy(true);
    setFailure(undefined);
    try {
      const result = kind === "session" ?
        record ? await editAcademicSession(record.id, name, startsOn, endsOn) : await createAcademicSession(name, startsOn, endsOn) :
        record ? await editAcademicTerm(record.id, name, startsOn, endsOn) : await createAcademicTerm(academicSessionId ?? "", name, startsOn, endsOn);
      onSaved(actionData(result));
    } catch (problem) {
      setFailure(problem);
    } finally {
      setBusy(false);
    }
  }

  return <form className={styles.periodForm} method="post" onSubmit={(event) => void submit(event)}>
    <ErrorNotice error={failure} />
    <fieldset disabled={busy} className={styles.fields}>
      <label>{kind === "session" ? "Session name" : "Term name"}
        <input autoFocus name="name" required maxLength={100} defaultValue={record?.name}
          placeholder={kind === "session" ? "e.g. 2026/2027" : "e.g. First term"} />
      </label>
      <label>Starts on<input name="startsOn" type="date" required defaultValue={record?.startsOn}
        min={bounds?.startsOn} max={bounds?.endsOn} /></label>
      <label>Ends on<input name="endsOn" type="date" required defaultValue={record?.endsOn}
        min={bounds?.startsOn} max={bounds?.endsOn} /></label>
    </fieldset>
    {bounds && <p className={styles.hint}>Term dates must stay between {bounds.startsOn} and {bounds.endsOn}.</p>}
    <div className="staff-actions">
      <button className="staff-button" disabled={busy}>{busy ? "Saving…" : `${record ? "Save" : "Create"} ${label}`}</button>
      <button className="staff-button staff-button-secondary" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
