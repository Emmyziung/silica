import Link from "next/link";
import { list, read } from "../server/express";
import { pageData, pageNumber } from "../server/session";
import { entryPath } from "./staff-api";
import type { Offering, ResultWindows, School, Term } from "./staff-api";
import { Notice, PageControls } from "./staff-ui";
import { CutoffSettings } from "./cutoff-settings";
import { ClassContacts, type Contact } from "./classes/class-contacts";
import { TeacherClassPicker } from "./teacher-class-picker";
import { setClassReviewPolicy } from "../server/report-actions";
import { ActionButton } from "./action-button";
import { resultTermContext } from "./result-term";
import { resultHref } from "./result-navigation";
import { ResultQueues, type QueueSearch } from "./result-queues";

export type ResultsSearch = QueueSearch & { contactClass?: string; term?: string; view?: string };
type ContactClass = { id: string; name: string; missingParentEmails: number };

export async function StaffResults({ search, base }: { search: ResultsSearch; base: "/staff" | "/staff/results" }) {
  const { identity, school, term, terms } = await resultTermContext(search.term, true);
  const admin = identity.role === "SCHOOL_ADMIN";
  const subjectsView = search.view === "subjects" || Boolean(search.contactClass);
  return <div className="staff-stack staff-page">
    <header className="staff-page-heading"><div><h1>Results</h1>{term && <p>{term.name} · {term.status === "CLOSED" ? "Closed term" : "Active term"}</p>}</div></header>
    {!term ? <Notice>No active or previous terms are available to you. {admin && <Link href="/staff/setup#academic-calendar">Open the academic calendar</Link>}</Notice> : <>
      <form className="staff-inline-form" action={base} method="get">
        {subjectsView && <input type="hidden" name="view" value="subjects" />}
        {!subjectsView && search.queue && <input type="hidden" name="queue" value={search.queue} />}
        <label>Term<select name="term" defaultValue={term.id}>
          {terms.map((option) => <option key={option.id} value={option.id}>{option.name} · {option.startsOn} · {option.status === "CLOSED" ? "Closed" : "Active"}</option>)}
        </select></label>
        <button className="staff-button staff-button-secondary">View term</button>
      </form>
      <nav className="staff-actions" aria-label="Results views">
        <Link prefetch={false} className="staff-button staff-button-secondary" aria-current={!subjectsView ? "page" : undefined}
          href={resultHref(base, term.id)}>Work queues</Link>
        <Link prefetch={false} className="staff-button staff-button-secondary" aria-current={subjectsView ? "page" : undefined}
          href={resultHref(base, term.id, { view: "subjects" })}>Class subjects</Link>
        <Link prefetch={false} className="staff-button staff-button-secondary" href={resultHref("/staff/results/report-cards", term.id)}>Report cards</Link>
        {admin && term.status === "ACTIVE" && <Link prefetch={false} className="staff-button staff-button-secondary"
          href={resultHref("/staff/results/close-blockers", term.id)}>Term closure blockers</Link>}
        {admin && <Link prefetch={false} className="staff-button staff-button-secondary" href={resultHref("/staff/results/audit", term.id)}>Audit history</Link>}
      </nav>
      {subjectsView ? <ClassSubjects search={search} base={base} term={term} school={school} admin={admin} /> :
        <ResultQueues search={search} base={base} term={term} admin={admin} timezone={school.timezone} />}
    </>}
  </div>;
}

async function ClassSubjects({ search, base, term, school, admin }: { search: ResultsSearch; base: "/staff" | "/staff/results"; term: Term; school: School; admin: boolean }) {
  const page = pageNumber(search.page);
  const entry = entryPath(term.id);
  const active = term.status === "ACTIVE";
  const [offerings, windows, classes, policy] = await pageData("staff", () => Promise.all([
    list<Offering>(entry + "/offerings", page),
    admin && active ? read<ResultWindows>(entry + "/lifecycle") : null,
    admin || !active ? [] : read<ContactClass[]>(entry + "/contact-classes"),
    admin && active ? read<{ classReviewRequired: boolean }>("academic/result-entry/review-policy") : null,
  ]));
  const currentClass = classes.find(({ id }) => id === search.contactClass) ?? classes[0];
  const contacts = currentClass ? await pageData("staff", () => read<Contact[]>(entry + "/classes/" + currentClass.id + "/contacts")) : [];
  const missing = classes.reduce((total, classroom) => total + classroom.missingParentEmails, 0);

  return <>
    {windows && <CutoffSettings termId={term.id} windows={windows} timezone={school.timezone} now={Date.now()} />}
    {policy && <section className="staff-panel staff-stack" aria-labelledby="review-policy">
      <h2 id="review-policy">Student report review</h2>
      <p>{policy.classReviewRequired ? "Class teachers review complete reports and send them to the admin." :
        "Complete reports go directly to the admin for approval."}</p>
      <ActionButton invoke={setClassReviewPolicy.bind(null, !policy.classReviewRequired)} className="staff-button staff-button-secondary"
        label={policy.classReviewRequired ? "Use direct admin review" : "Require class-teacher review"} />
    </section>}
    {currentClass && <details className="staff-panel" open={Boolean(search.contactClass)}>
      <summary>Parent emails for your classes{missing > 0 ? ` · ${missing} missing` : ""}</summary>
      {classes.length > 1 && <TeacherClassPicker active={currentClass.id} page={page} base={base} termId={term.id} classes={classes.map(({ id, name }) => ({ id, name }))} />}
      <ClassContacts key={currentClass.id} termId={term.id} classId={currentClass.id} contacts={contacts} />
    </details>}
    <section aria-labelledby="offerings-title" className="staff-panel staff-stack">
      <h2 id="offerings-title">{admin ? "Class subjects" : "Your assignments"}</h2>
      {offerings.data.length ? <ul className="staff-list">{offerings.data.map((offering) => <li key={offering.id} className="staff-list-row">
        <div><strong>{offering.subject.name}</strong><p>{offering.classroom.name}</p></div>
        <div className="staff-actions">
          {!admin && offering.assignments.subjectTeacher && <span className="staff-tag">Subject teacher</span>}
          {!admin && offering.assignments.classTeacher && <span className="staff-tag">Class teacher</span>}
          <Link prefetch={false} className="staff-button staff-button-secondary" href={resultHref(`/staff/results/${offering.id}`, term.id)}
            aria-label={`Open ${offering.classroom.name} ${offering.subject.name}`}>Open roster</Link>
        </div>
      </li>)}</ul> : <Notice>There are no class subjects available to you this term.</Notice>}
      <PageControls {...offerings.meta} pageHref={(number) => resultHref(base, term.id, {
        view: "subjects", page: String(number), ...(search.contactClass && currentClass ? { contactClass: currentClass.id } : {}),
      })} />
    </section>
  </>;
}
