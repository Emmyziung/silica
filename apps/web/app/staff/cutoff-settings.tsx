"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { setTeacherCutoff } from "../server/staff-actions";
import { actionData } from "../server/portal-errors";
import { formatDate, type ResultWindows } from "./staff-api";
import { ErrorNotice, Notice } from "./staff-ui";

export function CutoffSettings({ termId, timezone, windows, now }: { termId: string; timezone: string; windows: ResultWindows; now: number }) {
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const cutoff = windows.teacherEntryClosesAt;
  const closed = Boolean(cutoff && Date.parse(cutoff) <= now);

  async function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const chosen = new Date(String(new FormData(event.currentTarget).get("cutoff")));
    setError(undefined);
    setSaved(false);
    if (!Number.isFinite(chosen.getTime()) || chosen.getTime() <= Date.now()) {
      setError(new Error("Choose a time in the future."));
      return;
    }
    setBusy(true);
    try {
      actionData(await setTeacherCutoff(termId, chosen.toISOString()));
      setSaved(true);
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  return <section className="staff-panel staff-stack" aria-labelledby="cutoff-title">
    <div><p className="staff-kicker">Term settings</p><h2 id="cutoff-title">Score-entry cutoff</h2></div>
    <ErrorNotice error={error} />
      <p>{cutoff ? `Current cutoff: ${formatDate(cutoff, timezone)} (${timezone}).` : "Set a cutoff before teachers can enter marks. Publication opens after this time."}</p>
      {closed ? <Notice>The entry window is closed.</Notice> : <form method="post" onSubmit={(event) => void update(event)} className="staff-inline-form">
        <label>Cutoff date and time (your device time)<input name="cutoff" type="datetime-local" required /></label>
        <button type="submit" className="staff-button" disabled={busy}>{busy ? "Saving…" : "Save cutoff"}</button>
      </form>}
      {saved && <Notice kind="success">Cutoff saved.</Notice>}
  </section>;
}
