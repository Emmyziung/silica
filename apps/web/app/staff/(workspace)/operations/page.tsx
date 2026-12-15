import Link from "next/link";
import { notFound } from "next/navigation";
import { read } from "../../../server/express";
import { pageData, staffContext } from "../../../server/session";
import { resultHref } from "../../result-navigation";
import { Notice } from "../../staff-ui";

const setupLinks = {
  calendar: { label: "Activate a term", href: "/staff/setup#academic-calendar" },
  classSubjects: { label: "Set up class subjects", href: "/staff/classes" },
  grading: { label: "Configure grading", href: "/staff/setup#term-grading" },
  teachers: { label: "Review teaching assignments", href: "/staff/teachers" },
  enrollment: { label: "Enroll students", href: "/staff/students" },
} as const;

type Operations = {
  term: { id: string; name: string } | null;
  setup: Record<keyof typeof setupLinks, boolean>;
  missingAllocations: number; availableCredits: number; pendingReviews: number; openCorrections: number; expiredCorrections: number;
};

export default async function OperationsPage() {
  const { identity } = await pageData("staff", staffContext);
  if (identity.role !== "SCHOOL_ADMIN") notFound();
  const data = await pageData("staff", () => read<Operations>("academic/operations"));
  const incomplete = (Object.keys(setupLinks) as (keyof typeof setupLinks)[]).filter((key) => !data.setup[key]);
  return <div className="staff-page staff-stack">
    <header className="staff-page-heading"><div><h1>School operations</h1>{data.term && <p>{data.term.name}</p>}</div></header>
    <section className="staff-panel staff-stack">
      <h2>Setup</h2>
      {incomplete.length ? <ul className="staff-list">{incomplete.map((key) => <li className="staff-list-row" key={key}>
        <Link href={setupLinks[key].href}>{setupLinks[key].label}</Link>
      </li>)}</ul> : <Notice>The school’s core setup is ready for result entry.</Notice>}
    </section>
    <section className="staff-panel staff-stack">
      <h2>Credits</h2>
      <dl className="staff-metrics">
        <div><dt>Available school credits</dt><dd>{data.availableCredits}</dd></div>
        {data.term && <div><dt>Students missing an allocation</dt><dd>{data.missingAllocations}</dd></div>}
      </dl>
      <Link href={data.term ? "/staff/credits?coverage=missing" : "/staff/credits"}>Manage credits</Link>
    </section>
    {data.term && <section className="staff-panel staff-stack">
      <h2>Review and corrections</h2>
      <dl className="staff-metrics">
        <div><dt>Reports awaiting admin review</dt><dd><Link href={resultHref("/staff/results", data.term.id,
          { queue: "reports", status: "AWAITING_ADMIN" })}>{data.pendingReviews}</Link></dd></div>
        <div><dt>Open corrections</dt><dd><Link href={resultHref("/staff/results", data.term.id,
          { queue: "corrections", status: "OPEN" })}>{data.openCorrections}</Link></dd></div>
        <div><dt>Expired corrections</dt><dd><Link href={resultHref("/staff/results", data.term.id,
          { queue: "corrections", status: "EXPIRED" })}>{data.expiredCorrections}</Link></dd></div>
      </dl>
    </section>}
    <Link href="/staff/jobs">View import jobs</Link>
  </div>;
}
