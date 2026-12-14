"use client";

import Link from "next/link";
import { useState } from "react";

import { transitionAcademicTerm } from "../../../server/staff-actions";
import { returnToSignIn, type PortalFailure } from "../../../server/portal-errors";
import type { AcademicSession, Term } from "../../staff-api";
import { resultHref } from "../../result-navigation";
import { ErrorNotice, Notice } from "../../staff-ui";
import styles from "./calendar.module.css";
import { PeriodForm } from "./period-form";

function dateLabel(value: string) {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
    .format(new Date(value + "T00:00:00.000Z"));
}

function rangeLabel(period: Pick<AcademicSession, "startsOn" | "endsOn">) {
  return `${dateLabel(period.startsOn)} – ${dateLabel(period.endsOn)}`;
}

export function AcademicCalendar({ sessions, terms, activeTermId }: {
  sessions: AcademicSession[];
  terms: Term[];
  activeTermId: string | undefined;
}) {
  const [editor, setEditor] = useState<string>();
  const [busyTerm, setBusyTerm] = useState<string>();
  const [failure, setFailure] = useState<PortalFailure | Error>();
  const [blockedTerm, setBlockedTerm] = useState<string>();
  const [message, setMessage] = useState("");

  function saved(kind: "session" | "term", name: string) {
    setEditor(undefined);
    setFailure(undefined);
    setMessage(`${name} ${kind === "session" ? "session" : "term"} saved.`);
  }

  async function transition(term: Term, action: "activate" | "close") {
    const confirmed = window.confirm(action === "activate" ?
      `Activate ${term.name}? Staff work and result setup will use this term.` :
      `Close ${term.name}? Its academic setup will become read-only. This cannot be undone.`);
    if (!confirmed) return;
    setBusyTerm(term.id);
    setBlockedTerm(undefined);
    setFailure(undefined);
    setMessage("");
    try {
      const result = await transitionAcademicTerm(term.id, action);
      if (!result.ok) {
        returnToSignIn(result.error);
        setFailure(result.error);
        if (result.error.code === "ACADEMIC_TERM_CLOSE_BLOCKED") setBlockedTerm(term.id);
        return;
      }
      setMessage(action === "activate" ? `${term.name} is now active.` : `${term.name} has been closed.`);
    } catch (problem) {
      setFailure(problem instanceof Error ? problem : new Error("The term could not be updated."));
    } finally {
      setBusyTerm(undefined);
    }
  }

  return <section className={`staff-panel staff-stack ${styles.calendar}`} id="academic-calendar" aria-labelledby="academic-calendar-title">
    <header className={styles.calendarHeading}>
      <div><p className="staff-kicker">Calendar management</p><h2 id="academic-calendar-title">Academic sessions and terms</h2>
        <p>Create future terms in advance. Close the current term before activating the next one.</p></div>
      {editor !== "new-session" && <button className="staff-button" type="button" disabled={Boolean(busyTerm)} onClick={() => {
        setEditor("new-session"); setFailure(undefined); setMessage("");
      }}>Create session</button>}
    </header>

    <ErrorNotice error={failure} />
    {failure && blockedTerm && <Link className="staff-button staff-button-secondary" prefetch={false}
      href={resultHref("/staff/results/close-blockers", blockedTerm)}>See unresolved reports</Link>}
    {message && <Notice kind="success">{message}</Notice>}
    {editor === "new-session" && <PeriodForm kind="session" onCancel={() => setEditor(undefined)}
      onSaved={(record) => saved("session", record.name)} />}

    {sessions.length === 0 ? <Notice>Create the first academic session to start scheduling terms.</Notice> :
      <div className={styles.sessionList}>{sessions.map((session) => {
        const sessionTerms = terms.filter(({ academicSessionId }) => academicSessionId === session.id);
        const sessionEditor = `session:${session.id}`;
        const newTermEditor = `new-term:${session.id}`;
        return <article className={styles.session} key={session.id}>
          <header className={styles.sessionHeading}>
            <div><h3>{session.name}</h3><p>{rangeLabel(session)}</p></div>
            <div className="staff-actions">
              <button className="staff-button staff-button-secondary" type="button" disabled={Boolean(busyTerm)} onClick={() => {
                setEditor(editor === sessionEditor ? undefined : sessionEditor); setFailure(undefined); setMessage("");
              }}>{editor === sessionEditor ? "Cancel editing" : "Edit session"}</button>
              <button className="staff-button staff-button-secondary" type="button" disabled={Boolean(busyTerm)} onClick={() => {
                setEditor(editor === newTermEditor ? undefined : newTermEditor); setFailure(undefined); setMessage("");
              }}>{editor === newTermEditor ? "Cancel" : "Schedule term"}</button>
            </div>
          </header>

          {editor === sessionEditor && <PeriodForm key={sessionEditor} kind="session" record={session} onCancel={() => setEditor(undefined)}
            onSaved={(record) => saved("session", record.name)} />}
          {editor === newTermEditor && <PeriodForm key={newTermEditor} kind="term" academicSessionId={session.id} bounds={session}
            onCancel={() => setEditor(undefined)} onSaved={(record) => saved("term", record.name)} />}

          {sessionTerms.length === 0 ? <p className={styles.empty}>No terms have been scheduled in this session.</p> :
            <ol className={styles.termList}>{sessionTerms.map((term) => {
              const termEditor = `term:${term.id}`;
              const working = busyTerm === term.id;
              return <li className={styles.term} data-status={term.status.toLowerCase()} key={term.id}>
                <div className={styles.termMain}>
                  <div><div className={styles.termTitle}><h4>{term.name}</h4><span>{term.status === "ACTIVE" ? "Active" : term.status === "CLOSED" ? "Closed" : "Draft"}</span></div>
                    <p>{rangeLabel(term)}</p></div>
                  <div className="staff-actions">
                    {term.status === "DRAFT" && <button className="staff-button staff-button-secondary" type="button" disabled={Boolean(busyTerm)}
                      onClick={() => { setEditor(editor === termEditor ? undefined : termEditor); setFailure(undefined); setMessage(""); }}>
                      {editor === termEditor ? "Cancel editing" : "Edit"}</button>}
                    {term.status === "DRAFT" && <button className="staff-button" type="button" disabled={Boolean(busyTerm) || Boolean(activeTermId)}
                      title={activeTermId ? "Close the active term before activating another one." : undefined}
                      onClick={() => void transition(term, "activate")}>{working ? "Activating…" : "Activate"}</button>}
                    {term.status === "ACTIVE" && <button className="staff-button staff-button-secondary" type="button" disabled={Boolean(busyTerm)}
                      onClick={() => void transition(term, "close")}>{working ? "Closing…" : "Close term"}</button>}
                  </div>
                </div>
                {term.status === "DRAFT" && activeTermId && <p className={styles.hint}>Close the active term before activating this draft.</p>}
                {editor === termEditor && <PeriodForm kind="term" record={term} academicSessionId={session.id} bounds={session}
                  onCancel={() => setEditor(undefined)} onSaved={(record) => saved("term", record.name)} />}
              </li>;
            })}</ol>}
        </article>;
      })}</div>}
  </section>;
}
