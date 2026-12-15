"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { actionData, type ActionResult } from "../server/portal-errors";
import { renameResultFilter, removeResultFilter, saveResultFilter,
  type ResultFilterSelection, type SavedResultFilter } from "../server/result-filter-actions";
import { resultHref } from "./result-navigation";
import { ErrorNotice } from "./staff-ui";

export function SavedResultFilters({ base, current, saved, classIds, subjectIds }: {
  base: string; current: ResultFilterSelection; saved: SavedResultFilter[]; classIds: string[]; subjectIds: string[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  async function act(action: () => Promise<ActionResult<unknown>>) {
    setBusy(true); setError(undefined);
    try {
      actionData(await action());
      router.refresh();
    } catch (problem) { setError(problem); }
    finally { setBusy(false); }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get("name") ?? "");
    void act(async () => {
      const result = await saveResultFilter(current, name);
      if (result.ok) form.reset();
      return result;
    });
  }

  return <details className="staff-stack">
    <summary>Saved filters{saved.length ? ` · ${saved.length}` : ""}</summary>
    <div className="staff-stack staff-form-top">
      <ErrorNotice error={error} />
      <form className="staff-inline-form" method="post" onSubmit={save}>
        <label>Filter name<input name="name" maxLength={80} required /></label>
        <button className="staff-button staff-button-secondary" disabled={busy}>Save current filters</button>
      </form>
      {saved.length > 0 && <ul className="staff-list">{saved.map(({ id, name, filters }) => {
        const available = (!filters.classId || classIds.includes(filters.classId)) && (!filters.subjectId || subjectIds.includes(filters.subjectId));
        const { termId, ...query } = filters;
        return <li className="staff-list-row" key={id}>
          <div>{available ? <Link prefetch={false} href={resultHref(base, termId, query)}>{name}</Link> :
            <p>{name} · Class or subject unavailable</p>}</div>
          <details>
            <summary>Manage filter</summary>
            <form className="staff-inline-form" method="post" onSubmit={(event) => {
              event.preventDefault();
              const nextName = String(new FormData(event.currentTarget).get("name") ?? "");
              void act(() => renameResultFilter(id, nextName));
            }}>
              <label>Filter name<input name="name" defaultValue={name} maxLength={80} required /></label>
              <button className="staff-button staff-button-secondary" disabled={busy}>Rename</button>
              <button className="staff-text-button" type="button" disabled={busy} onClick={() => void act(() => removeResultFilter(id))}>Remove</button>
            </form>
          </details>
        </li>;
      })}</ul>}
    </div>
  </details>;
}
