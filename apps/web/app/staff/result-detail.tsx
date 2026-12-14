import Link from "next/link";
import { list, PortalError, read } from "../server/express";
import { pageData } from "../server/session";
import { entryPath, studentName } from "./staff-api";
import type { Publication, ResultWindows, ResultWorkspace, Rules } from "./staff-api";
import { Notice, ResultStatus } from "./staff-ui";
import { ResultEditor } from "./result-editor";
import { resultHref } from "./result-navigation";
import { resultTermContext } from "./result-term";
import { ResultCorrectionForm } from "./result-correction-form";
import { requestResultCorrection } from "../server/staff-actions";

export async function ResultDetail({ offeringId, enrollmentId, selectedTerm }: { offeringId: string; enrollmentId: string; selectedTerm?: string | undefined }) {
  const { term, school, identity } = await resultTermContext(selectedTerm);
  if (!term) return <Notice>Activate a term to open results.</Notice>;
  const termEntry = entryPath(term.id);
  const offeringPath = termEntry + "/offerings/" + encodeURIComponent(offeringId);
  const enrollment = encodeURIComponent(enrollmentId);
  const data = await pageData("staff", async () => {
    const result = offeringPath + "/results/" + enrollment;
    const [row, rules, windows] = await Promise.all([
      read<ResultWorkspace>(result + "/workspace"), read<Rules>(offeringPath + "/rules").catch((error: unknown) => {
        if (error instanceof PortalError && error.status === 409) return null;
        throw error;
      }), read<ResultWindows>(termEntry + "/lifecycle"),
    ]);
    const publication = row.officialPublication ? (await list<Publication>(result + "/publications", 1, 1)).data[0] ?? null : null;
    return { offering: row.offering, row, rules, windows, publication };
  });

  return <div className="staff-stack staff-page">
    <div className="staff-actions">
      <Link prefetch={false} className="staff-back" href={resultHref("/staff/results", term.id, { queue: data.row.correction ? "corrections" : "results" })}>Results queues</Link>
      <Link prefetch={false} className="staff-back" href={resultHref("/staff/results/" + data.offering.id, term.id)}>Class roster</Link>
      {data.publication && <Link prefetch={false} className="staff-back"
        href={resultHref(`/staff/results/${data.offering.id}/${enrollmentId}/history`, term.id)}>Publication history</Link>}
      {identity.role === "SCHOOL_ADMIN" && <Link prefetch={false} className="staff-back" href={resultHref("/staff/results/audit", term.id,
        data.row.result ? { entityType: "RESULT", entityId: data.row.result.id } : { entityType: "ENROLLMENT", entityId: enrollmentId })}>Audit history</Link>}
    </div>
    <header className="staff-page-heading">
      <div><p className="staff-kicker">{data.offering.classroom.name} · {data.offering.subject.name}</p>
        <h1>{studentName(data.row.student)}</h1><p>{data.row.student.admissionNumber} · {term.name}</p></div>
      {data.row.result ? <ResultStatus result={data.row.result} /> :
        data.row.officialPublication ? <span className="staff-tag staff-tag-published">Official version {data.row.officialPublication.version}</span> :
        data.row.correction ? <span className="staff-tag">Correction case</span> : <ResultStatus result={null} />}
    </header>
    {identity.role === "SCHOOL_ADMIN" && <ResultCorrectionForm
      request={requestResultCorrection.bind(null, term.id, data.offering.id, enrollmentId)}
      published={Boolean(data.publication)} revision={data.row.actions.correctionRevision} />}
    {identity.role === "SCHOOL_ADMIN" && data.publication && !data.row.correction && data.row.actions.correctionBlocker &&
      <Notice>{data.row.actions.correctionBlocker}</Notice>}
    {data.rules ? <ResultEditor key={`${term.id}/${offeringId}/${enrollmentId}`} data={{ ...data, rules: data.rules }} termId={term.id} enrollmentId={enrollmentId}
      admin={identity.role === "SCHOOL_ADMIN"} termActive={term.status === "ACTIVE"} timeZone={school.timezone} initialTime={Date.now()} /> :
      <Notice>Configure both assessment and grading rules before entering marks. {identity.role === "SCHOOL_ADMIN" &&
        <Link href={resultHref("/staff/setup", undefined, { gradingTerm: term.id }) + "#term-grading"}>Open term grading</Link>}</Notice>}
  </div>;
}
