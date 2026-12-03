import Link from "next/link";
import { all } from "../../server/express";
import { pageData } from "../../server/session";
import { entryPath, studentName, termPath } from "../staff-api";
import type { Classroom, ClassSubject, Enrollment, Result, Student, Subject, Term } from "../staff-api";
import { StaffIcon } from "../staff-icon";
import { resultStatusLabel } from "../staff-ui";

type ClassResult = Result & { enrollmentId: string; offeringId: string; passed: boolean | null };
type Scored = ClassResult & { total: number };

const format = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const average = (results: Scored[]) => results.reduce((sum, { total }) => sum + total, 0) / results.length;
const published = (result: ClassResult): result is Scored => result.status === "PUBLISHED" && result.total !== null;

export async function ClassResultsSheet({ classroom, term, teacher }: { classroom: Classroom; term: Term; teacher: string | undefined }) {
  const data = await pageData("staff", async () => {
    const path = termPath(term.id);
    const classFilter = `classId=${classroom.id}`;
    const [enrollments, students, subjects, offerings, queue] = await Promise.all([
      all<Enrollment>(path + "/enrollments?" + classFilter),
      all<Student>("academic/students?includeArchived=true"),
      all<Subject>("academic/subjects?includeArchived=true"),
      all<ClassSubject>(path + "/subject-offerings?" + classFilter),
      all<ClassResult>(entryPath(term.id) + "/queue"),
    ]);
    const subjectById = new Map(subjects.map((subject) => [subject.id, subject]));
    const studentById = new Map(students.map((student) => [student.id, student]));
    const columns = offerings.map(({ id, subjectId, optional }) => ({
      id, name: subjectById.get(subjectId)?.name ?? "Subject", optional,
    })).sort((a, b) => a.name.localeCompare(b.name));
    const offeringIds = new Set(columns.map(({ id }) => id));
    const byEnrollment = new Map<string, Map<string, ClassResult>>();
    for (const result of queue) {
      if (result.status === "DRAFT" || !offeringIds.has(result.offeringId)) continue;
      const row = byEnrollment.get(result.enrollmentId) ?? new Map<string, ClassResult>();
      row.set(result.offeringId, result);
      byEnrollment.set(result.enrollmentId, row);
    }
    const rows = enrollments.flatMap(({ id, studentId, endedAt }) => {
      const student = studentById.get(studentId);
      const results = byEnrollment.get(id);
      if (!student || (endedAt && !results)) return [];
      const name = studentName(student);
      return [{ id, name, initials: student.firstName.slice(0, 1) + student.lastName.slice(0, 1),
        admissionNumber: student.admissionNumber, endedAt, results, publishedMarks: [...(results?.values() ?? [])].filter(published) }];
    }).sort((a, b) => a.name.localeCompare(b.name));
    return { columns, rows };
  });
  const current = data.rows.filter(({ endedAt }) => !endedAt);
  const marks = current.flatMap(({ publishedMarks }) => publishedMarks);
  const markedPasses = marks.filter(({ passed }) => passed !== null);
  const passRate = markedPasses.length ? 100 * markedPasses.filter(({ passed }) => passed).length / markedPasses.length : null;

  return <section className="class-sheet" aria-labelledby="class-sheet-title">
    <header className="class-sheet-header">
      <div>
        <h1 id="class-sheet-title">{classroom.name}</h1>
        <p className="class-sheet-term">{term.name} results</p>
      </div>
      <div className="class-sheet-teacher">
        <span className="class-card-book"><StaffIcon name="teachers" /></span>
        <dl><dt>Class teacher</dt><dd>{teacher ?? "Unassigned"}</dd></dl>
      </div>
    </header>
    <dl className="class-sheet-summary" aria-label="Term summary. Class average and pass rate use published marks.">
      <div><dt>Students</dt><dd>{current.length}</dd></div>
      <div><dt>Class average</dt><dd>{marks.length ? format.format(average(marks)) + "%" : "—"}</dd></div>
      <div><dt>Pass rate</dt><dd>{passRate === null ? "—" : format.format(passRate) + "%"}</dd></div>
    </dl>
    <div className="class-sheet-table-heading"><h2>Student results</h2><p>Summary uses published marks</p></div>
    <div className="class-sheet-scroll" role="region" tabIndex={0} aria-label="Student results table">
      <table>
        <thead><tr>
          <th scope="col">Student</th>
          {data.columns.map(({ id, name, optional }) => <th scope="col" key={id}>{name}{optional && <small>Optional</small>}</th>)}
          <th scope="col">Average</th>
        </tr></thead>
        <tbody>
          {data.rows.length === 0 && <tr><td colSpan={data.columns.length + 2} className="class-sheet-empty">No students are enrolled in this class.</td></tr>}
          {data.rows.map(({ id, name, initials, admissionNumber, endedAt, results, publishedMarks }) => <tr key={id}>
            <th scope="row"><span className="class-sheet-student">
              <span className="class-student-initials" aria-hidden="true">{initials}</span>
              <span>{name}<small>{admissionNumber}{endedAt && " · Previous enrollment"}</small></span>
            </span></th>
            {data.columns.map(({ id: offeringId, name: subject }) => {
              const result = results?.get(offeringId);
              return <td key={offeringId}>{result ? <>
                <Link prefetch={false} className="class-result-link" href={`/staff/results/${offeringId}/${id}`}
                  aria-label={`Open ${subject} result for ${name}. ${resultStatusLabel(result)}`}>{result.total === null ? "Review" : format.format(result.total)}</Link>
                {result.status !== "PUBLISHED" && <small>{resultStatusLabel(result)}</small>}
              </> : <span className="class-no-mark">—</span>}</td>;
            })}
            <td className="class-average">{publishedMarks.length ? format.format(average(publishedMarks)) + "%" : "—"}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
  </section>;
}
