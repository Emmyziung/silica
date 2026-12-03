import Link from "next/link";
import { list, read } from "../server/express";
import { pageData, staffContext } from "../server/session";
import { entryPath, studentName } from "./staff-api";
import type { Offering, Publication, ResultWindows, RosterRow, Rules } from "./staff-api";
import { Notice, ResultStatus } from "./staff-ui";
import { ResultEditor } from "./result-editor";
import { reportClassPath, type StudentReport } from "./classes/report-api";

export async function ResultDetail({ offeringId, enrollmentId }: { offeringId: string; enrollmentId: string }) {
  const { term, school, identity } = await pageData("staff", staffContext);
  if (!term) return <Notice>Activate a term to open results.</Notice>;
  const termEntry = entryPath(term.id);
  const offeringPath = termEntry + "/offerings/" + encodeURIComponent(offeringId);
  const enrollment = encodeURIComponent(enrollmentId);
  const data = await pageData("staff", async () => {
    const [offering, row, rules, windows] = await Promise.all([
      read<Offering>(offeringPath), read<RosterRow>(offeringPath + "/roster/" + enrollment),
      read<Rules>(offeringPath + "/rules"), read<ResultWindows>(termEntry + "/lifecycle"),
    ]);
    const publication = row.result?.officialPublication
      ? (await list<Publication>(offeringPath + "/results/" + enrollment + "/publications", 1, 1)).data[0] ?? null : null;
    const mayPublishReport = identity.role === "SCHOOL_ADMIN" && row.result?.status === "APPROVED" &&
      (await read<StudentReport>(reportClassPath(term.id, offering.classId) + "/" + enrollment)).status === "APPROVED";
    return { offering, row, rules, windows, publication, mayPublishReport };
  });

  return <div className="staff-stack staff-page">
    <Link prefetch={false} className="staff-back" href={"/staff/results/" + data.offering.id}>Class roster</Link>
    <header className="staff-page-heading">
      <div><p className="staff-kicker">{data.offering.classroom.name} · {data.offering.subject.name}</p>
        <h1>{studentName(data.row.student)}</h1><p>{data.row.student.admissionNumber} · {term.name}</p></div>
      <ResultStatus result={data.row.result} />
    </header>
    <ResultEditor key={enrollmentId} data={data} termId={term.id} enrollmentId={enrollmentId}
      timeZone={school.timezone} initialTime={Date.now()} />
  </div>;
}
