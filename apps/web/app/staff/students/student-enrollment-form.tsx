import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { read, studentName, termPath, write } from "../staff-api";
import type { Classroom, Enrollment, StudentProfile } from "../staff-api";
import { ErrorNotice, Notice } from "../staff-ui";

const idPreferenceKey = "silica.student.auto-id";

export function StudentEnrollmentForm({ classrooms, students, enrollments, termId, reload }: {
  classrooms: Classroom[]; students: StudentProfile[]; enrollments: Enrollment[]; termId: string | undefined; reload: () => void;
}) {
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [automatic, setAutomatic] = useState(false);
  const [preview, setPreview] = useState("");
  const [previewVersion, refreshPreview] = useState(0);
  const [profile, setProfile] = useState<StudentProfile>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const [notice, setNotice] = useState("");
  const enrolled = new Set(enrollments.map(({ studentId }) => studentId));
  const available = students.filter(({ id }) => !enrolled.has(id));

  useEffect(() => { setAutomatic(localStorage.getItem(idPreferenceKey) === "true"); }, []);
  useEffect(() => {
    if (!automatic) return;
    let active = true;
    setPreview("");
    void read<{ admissionNumber: string }>("academic/students/generated-id").then(
      ({ admissionNumber }) => { if (active) setPreview(admissionNumber); },
      (error: unknown) => { if (active) setFailure(error); },
    );
    return () => { active = false; };
  }, [automatic, previewVersion]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const classId = String(fields.get("classId") ?? "");
    setBusy(true); setFailure(undefined); setNotice("");
    try {
      let studentId = profile?.id ?? String(fields.get("studentId"));
      if (!profile && mode === "new") {
        const student = await write<StudentProfile>("academic/students", "POST", {
          firstName: String(fields.get("firstName")), middleName: String(fields.get("middleName")).trim() || null,
          lastName: String(fields.get("lastName")), parentEmail: String(fields.get("parentEmail")).trim() || null,
          admissionNumber: automatic ? preview : String(fields.get("admissionNumber")),
        });
        studentId = student.id;
        setProfile(student);
      }
      if (classId && termId) await write(`${termPath(termId)}/enrollments`, "POST", { studentId, classId });
      setProfile(undefined);
      setNotice(classId && termId ? "Student enrolled." : "Student profile saved.");
      form.reset();
      refreshPreview((previous) => previous + 1);
      reload();
    } catch (problem) { setFailure(problem); } finally { setBusy(false); }
  }

  return <section className="staff-panel staff-stack">
    <h2>Add a student</h2>
    <ErrorNotice error={failure} />
    {notice && <Notice kind="success">{notice}</Notice>}
    <form className="staff-stack" onSubmit={(event) => void save(event)}>
      <fieldset className="staff-stack" disabled={busy}>
        {profile ? <Notice>{studentName(profile)}’s profile is saved. Choose a class to finish enrollment.</Notice> : <>
          {termId && <label>Student profile<select value={mode} onChange={(event) => setMode(event.target.value === "existing" ? "existing" : "new")}>
            <option value="new">New student</option><option value="existing">Existing student</option>
          </select></label>}
          {mode === "new" ? <>
            <div className="staff-form-grid">
              <label>First name<input name="firstName" required maxLength={100} /></label>
              <label>Middle name (optional)<input name="middleName" maxLength={100} /></label>
              <label>Last name<input name="lastName" required maxLength={100} /></label>
              <label>Parent email (optional at enrollment)<input name="parentEmail" type="email" maxLength={320} /></label>
            </div>
            <div className="staff-stack">
              <label>ID number{automatic ? <input key="auto" name="admissionNumber" value={preview} disabled placeholder="Generating ID…" /> :
                <input key="manual" name="admissionNumber" required maxLength={64} />}</label>
              <label className="staff-checkbox staff-small"><input type="checkbox" checked={automatic} onChange={(event) => {
                setAutomatic(event.target.checked);
                localStorage.setItem(idPreferenceKey, String(event.target.checked));
              }} />Use an auto-generated ID instead</label>
              {automatic && !preview && failure instanceof Error && <button type="button" className="staff-text-button" onClick={() => refreshPreview((previous) => previous + 1)}>Try another ID</button>}
            </div>
          </> : <label>Choose a student<select name="studentId" required defaultValue="">
            <option value="" disabled>{available.length ? "Select a student" : "No unenrolled profiles"}</option>
            {available.map((student) => <option key={student.id} value={student.id}>{studentName(student)} · {student.admissionNumber}</option>)}
          </select></label>}
        </>}
        {termId && classrooms.length > 0 && <label>Class<select name="classId" required={mode === "existing" || Boolean(profile)} defaultValue="">
          <option value="">Enroll later</option>
          {classrooms.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>}
        <div className="staff-actions">
          <button className="staff-button" disabled={!profile && mode === "new" && automatic && !preview}>{busy ? "Saving…" : "Save student"}</button>
          {profile && <button type="button" className="staff-text-button" onClick={() => { setProfile(undefined); reload(); }}>Finish later</button>}
        </div>
      </fieldset>
    </form>
  </section>;
}
