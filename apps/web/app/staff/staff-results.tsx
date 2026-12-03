import Link from "next/link";
import { list, read } from "../server/express";
import { pageData, pageNumber, staffContext } from "../server/session";
import { entryPath } from "./staff-api";
import type { Offering, ResultWindows } from "./staff-api";
import { Notice, PageControls } from "./staff-ui";
import { CutoffSettings } from "./cutoff-settings";
import { ClassContacts, type Contact } from "./classes/class-contacts";
import { TeacherClassPicker } from "./teacher-class-picker";
import { setClassReviewPolicy } from "../server/report-actions";
import { ActionButton } from "./action-button";

export type ResultsSearch = { page?: string; contactClass?: string };
type ContactClass = { id: string; name: string; missingParentEmails: number };

export async function StaffResults({ search, base }: { search: ResultsSearch; base: "/staff" | "/staff/results" }) {
  const { identity, school, term } = await pageData("staff", staffContext);
  if (!term) return <Notice>Activate a term to open results.</Notice>;
  const page = pageNumber(search.page);
  const admin = identity.role === "SCHOOL_ADMIN";
  const entry = entryPath(term.id);
  const [offerings, windows, classes, policy] = await pageData("staff", () => Promise.all([
    list<Offering>(entry + "/offerings", page),
    admin ? read<ResultWindows>(entry + "/lifecycle") : null,
    admin ? [] : read<ContactClass[]>(entry + "/contact-classes"),
    admin ? read<{ classReviewRequired: boolean }>("academic/result-entry/review-policy") : null,
  ]));
  const currentClass = classes.find(({ id }) => id === search.contactClass) ?? classes[0];
  const contacts = currentClass ? await pageData("staff", () => read<Contact[]>(entry + "/classes/" + currentClass.id + "/contacts")) : [];
  const missing = classes.reduce((total, classroom) => total + classroom.missingParentEmails, 0);

  return <div className="staff-stack staff-page">
    <header className="staff-page-heading"><div><h1>Results</h1><p>{term.name}</p></div></header>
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
      {classes.length > 1 && <TeacherClassPicker active={currentClass.id} page={page} base={base} classes={classes.map(({ id, name }) => ({ id, name }))} />}
      <ClassContacts key={currentClass.id} termId={term.id} classId={currentClass.id} contacts={contacts} />
    </details>}
    <section aria-labelledby="offerings-title" className="staff-panel staff-stack">
      <h2 id="offerings-title">{admin ? "Class subjects" : "Your assignments"}</h2>
      {offerings.data.length ? <ul className="staff-list">{offerings.data.map((offering) => <li key={offering.id} className="staff-list-row">
        <div><strong>{offering.subject.name}</strong><p>{offering.classroom.name}</p></div>
        <div className="staff-actions">
          {!admin && offering.assignments.subjectTeacher && <span className="staff-tag">Subject teacher</span>}
          {!admin && offering.assignments.classTeacher && <span className="staff-tag">Class teacher</span>}
          <Link prefetch={false} className="staff-button staff-button-secondary" href={`/staff/results/${offering.id}`}
            aria-label={`Open ${offering.classroom.name} ${offering.subject.name}`}>Open roster</Link>
        </div>
      </li>)}</ul> : <Notice>There are no class subjects available to you this term.</Notice>}
      <PageControls {...offerings.meta} pageHref={(number) => base + "?" + new URLSearchParams({
        page: String(number), ...(search.contactClass && currentClass ? { contactClass: currentClass.id } : {}),
      })} />
    </section>
  </div>;
}
