import { studentName } from "../staff/staff-api";
import type { CardSnapshot, IssuedCard } from "./card-api";
import styles from "./report-card.module.css";

const marks = new Intl.NumberFormat("en-NG", { maximumFractionDigits: 2 });

export function ReportCardDocument({ snapshot, issue, logo }: {
  snapshot: CardSnapshot; issue?: Pick<IssuedCard, "issuedAt" | "version">; logo?: string | undefined;
}) {
  const { school, student, classroom, session, term, subjects, averageHundredths, position, comments, signatories } = snapshot;
  const schemes = [...new Map(subjects.map(({ grading }) => [grading.id, grading])).values()];
  const schemeNumbers = new Map(schemes.map(({ id }, index) => [id, index + 1]));
  const issuedDate = issue && new Intl.DateTimeFormat("en-NG", { dateStyle: "long", timeZone: school.timezone }).format(new Date(issue.issuedAt));
  return <article className={styles.document} aria-label={"Report card for " + studentName(student)} data-report-card>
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
    <table className={styles.marks} aria-label="Published subject marks">
      <thead><tr><th scope="col">Subject</th><th scope="col">Component marks</th><th scope="col">Total / 100</th><th scope="col">Grade</th></tr></thead>
      <tbody>{subjects.map(({ resultId, name, grade, totalHundredths, components, grading }) => <tr key={resultId}>
        <th scope="row">{name}</th>
        <td><ul className={styles.components}>{components.map(({ name: component, maximum, score }, index) =>
          <li key={index}><span>{component}</span><span>{score === null ? "—" : marks.format(score)} / {marks.format(maximum)}</span></li>,
        )}</ul></td>
        <td className={styles.total}>{marks.format(totalHundredths / 100)}</td>
        <td>{grade}{schemes.length > 1 && <sup aria-label={grading.name}>{schemeNumbers.get(grading.id)}</sup>}</td>
      </tr>)}</tbody>
    </table>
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
