import { Fragment } from "react";
import { studentName } from "../staff/staff-api";
import type { CardSnapshot, IssuedCard } from "./card-api";
import styles from "./report-card.module.css";

const marks = new Intl.NumberFormat("en-NG", { maximumFractionDigits: 2 });
const assessmentsPerPrintTable = 5;

function assessmentColumns(subjects: CardSnapshot["subjects"]) {
  const columns = new Map<string, { key: string; label: string; order: number }>();
  const rows = subjects.map((subject) => {
    const occurrences = new Map<string, number>();
    const assessments = new Map(subject.components.map((component) => {
      const name = component.name.trim().replace(/\s+/gu, " ");
      const normalized = name.toLowerCase();
      const occurrence = (occurrences.get(normalized) ?? 0) + 1;
      occurrences.set(normalized, occurrence);
      const key = JSON.stringify([normalized, occurrence]);
      if (!columns.has(key)) {
        const label = occurrence === 1 ? name : `${name} (${occurrence})`;
        const order = /^(exam|examination)$/u.test(normalized) ? 0 : /^tests?$/u.test(normalized) ? 1 : 2;
        columns.set(key, { key, label, order });
      }
      return [key, component];
    }));
    return { subject, assessments };
  });
  return { columns: [...columns.values()].sort((a, b) => a.order - b.order), rows };
}

function MarksTable({ columns, rows, schemeNumbers, sectionLabel }: ReturnType<typeof assessmentColumns> & {
  schemeNumbers: Map<string, number>; sectionLabel?: string;
}) {
  return <table className={styles.marks} aria-label={sectionLabel ?? "Published subject marks"}>
    <colgroup className={styles.subjectColumn} />
    {columns.map(({ key }) => <colgroup key={key} span={2} />)}
    {sectionLabel ? <colgroup><col className={styles.printTotalColumn} /><col className={styles.printGradeColumn} /></colgroup> : <colgroup span={2} />}
    <thead>
      {sectionLabel && <tr><th className={styles.printHeading} colSpan={columns.length * 2 + 3}>{sectionLabel}</th></tr>}
      <tr>
        <th className={styles.subjectCell} scope="col" rowSpan={2}>Subject</th>
        {columns.map(({ key, label }) => <th key={key} scope="colgroup" colSpan={2}>{label}</th>)}
        <th scope="col" rowSpan={2}>Total / 100</th>
        <th scope="col" rowSpan={2}>Grade</th>
      </tr>
      <tr>{columns.map(({ key }) => <Fragment key={key}>
        <th scope="col">Score</th><th scope="col">Obtainable</th>
      </Fragment>)}</tr>
    </thead>
    <tbody>{rows.map(({ subject: { resultId, name, grade, totalHundredths, grading }, assessments }) => <tr key={resultId}>
      <th className={styles.subjectCell} scope="row">{name}</th>
      {columns.map(({ key }) => {
        const component = assessments.get(key);
        return <Fragment key={key}>
          <td>{component?.score == null ? "—" : marks.format(component.score)}</td>
          <td>{component ? marks.format(component.maximum) : "—"}</td>
        </Fragment>;
      })}
      <td className={styles.total}>{marks.format(totalHundredths / 100)}</td>
      <td>{grade}{schemeNumbers.size > 1 && <sup aria-label={grading.name}>{schemeNumbers.get(grading.id)}</sup>}</td>
    </tr>)}</tbody>
  </table>;
}

export function ReportCardDocument({ snapshot, issue, logo }: {
  snapshot: CardSnapshot; issue?: Pick<IssuedCard, "issuedAt" | "version">; logo?: string | undefined;
}) {
  const { school, student, classroom, session, term, subjects, averageHundredths, position, comments, signatories } = snapshot;
  const schemes = [...new Map(subjects.map(({ grading }) => [grading.id, grading])).values()];
  const schemeNumbers = new Map(schemes.map(({ id }, index) => [id, index + 1]));
  const { columns, rows } = assessmentColumns(subjects);
  const splitForPrint = columns.length > assessmentsPerPrintTable;
  const issuedDate = issue && new Intl.DateTimeFormat("en-NG", { dateStyle: "long", timeZone: school.timezone }).format(new Date(issue.issuedAt));
  return <article className={styles.document} aria-label={"Report card for " + studentName(student)} data-report-card
    data-wide-marks={columns.length > 4 || undefined}>
    <header className={styles.heading}>
      {logo && <img src={logo} width={58} height={58} className={styles.logo} alt="" />}
      <div className={styles.school}>
        <p className={styles.schoolName}>{school.name}</p>
        {school.address && <p>{school.address}</p>}
        {school.contact && <p>{school.contact}</p>}
      </div>
      <div className={styles.documentInfo}>
        <h2>Student report card</h2>
        {issue ? <p>Version {issue.version} · {issuedDate}</p> : <p className={styles.preview}>Preview for review</p>}
      </div>
    </header>
    <dl className={styles.identity}>
      <div className={styles.student}><dt>Student</dt><dd>{studentName(student)}</dd></div>
      <div><dt>Admission number</dt><dd>{student.admissionNumber}</dd></div>
      <div><dt>Class</dt><dd>{classroom}</dd></div>
      <div><dt>Session</dt><dd>{session}</dd></div>
      <div><dt>Term</dt><dd>{term}</dd></div>
    </dl>
    <div className={splitForPrint ? `${styles.marksScroll} ${styles.screenMarks}` : styles.marksScroll}
      role="region" aria-label="Subject marks table" tabIndex={0}>
      <MarksTable columns={columns} rows={rows} schemeNumbers={schemeNumbers} />
    </div>
    {splitForPrint && <div className={styles.printMarks}>
      {Array.from({ length: Math.ceil(columns.length / assessmentsPerPrintTable) }, (_, index) => {
        const start = index * assessmentsPerPrintTable;
        const end = Math.min(start + assessmentsPerPrintTable, columns.length);
        return <MarksTable key={start} columns={columns.slice(start, end)} rows={rows} schemeNumbers={schemeNumbers}
          sectionLabel={`Assessment columns ${start + 1}–${end} of ${columns.length}`} />;
      })}
    </div>}
    <dl className={styles.summary}>
      <div><dt>Overall average</dt><dd>{marks.format(averageHundredths / 100)}%</dd></div>
      {position && <div><dt>Class position</dt><dd>{position.rank} of {position.size}</dd></div>}
    </dl>
    {(comments.teacher !== null || comments.principal !== null) && <dl className={styles.comments}>
      {comments.teacher !== null && <div><dt>Class teacher comment</dt><dd>{comments.teacher || "—"}</dd></div>}
      {comments.principal !== null && <div><dt>School head comment</dt><dd>{comments.principal || "—"}</dd></div>}
    </dl>}
    <section className={styles.legend} aria-label="Grading legend">
      <h3>Grading legend</h3>
      {schemes.map(({ id, name, bands, passMark }, index) => <div key={id}>
        <p><strong>{schemes.length > 1 && (index + 1) + ". "}{name}</strong> · Pass mark {marks.format(passMark)}%</p>
        <ul>{[...bands].sort((a, b) => b.minimum - a.minimum).map(({ label, minimum }) =>
          <li key={label}>{label} · {marks.format(minimum)}% and above</li>,
        )}</ul>
      </div>)}
    </section>
    {signatories.length > 0 && <footer className={styles.signatures}>
      {signatories.map(({ name, title, signatureLine }, index) => <div key={index}>
        {signatureLine && <p className={styles.signatureLine}>Signature</p>}
        {name && <p className={styles.signatoryName}>{name}</p>}
        {title && <p>{title}</p>}
      </div>)}
    </footer>}
  </article>;
}
