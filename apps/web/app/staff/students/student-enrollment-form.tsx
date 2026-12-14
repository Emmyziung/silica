"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { studentName } from "../staff-api";
import { addStudent, enrollStudent, nextStudentId } from "../../server/staff-actions";
import { actionData } from "../../server/portal-errors";
import type { Classroom, Enrollment, StudentProfile } from "../staff-api";
import { ErrorNotice, Notice } from "../staff-ui";

const idPreferenceKey = "silica.student.auto-id";

export function StudentEnrollmentForm({ classrooms, students, enrollments, termId, suggestedId }: {
  classrooms: Classroom[]; students: StudentProfile[]; enrollments: Enrollment[]; termId: string | undefined; suggestedId: string;
}) {
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [automatic, setAutomatic] = useState(false);
  const [alternate, setAlternate] = useState<{ baseline: string; value: string }>();
  const preview = alternate?.baseline === suggestedId ? alternate.value : suggestedId;
  const [profile, setProfile] = useState<StudentProfile>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const [notice, setNotice] = useState("");
  const enrolled = new Set(enrollments.map(({ studentId }) => studentId));
  const available = students.filter(({ id, archivedAt }) => !archivedAt && !enrolled.has(id));

  useEffect(() => { setAutomatic(localStorage.getItem(idPreferenceKey) === "true"); }, []);
  async function refreshPreview() {
    setBusy(true);
    setFailure(undefined);
    try {
      const { admissionNumber } = actionData(await nextStudentId());
      setAlternate({ baseline: suggestedId, value: admissionNumber });
    } catch (error) { setFailure(error); }
    finally { setBusy(false); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const classId = String(fields.get("classId") ?? "");
    setBusy(true); setFailure(undefined); setNotice("");
    try {
      let studentId = profile?.id ?? String(fields.get("studentId"));
      if (!profile && mode === "new") {
        const student = actionData(await addStudent({
          firstName: String(fields.get("firstName")), middleName: String(fields.get("middleName")).trim() || null,
          lastName: String(fields.get("lastName")), parentEmail: String(fields.get("parentEmail")).trim() || null,
          admissionNumber: automatic ? preview : String(fields.get("admissionNumber")),
        }));
        studentId = student.id;
        setProfile(student);
      }
      if (classId && termId) actionData(await enrollStudent(termId, studentId, classId));
      setProfile(undefined);
      setNotice(classId && termId ? "Student enrolled." : "Student profile saved.");
      form.reset();
      setAlternate(undefined);
    } catch (problem) { setFailure(problem); } finally { setBusy(false); }
  }

  return <section className="staff-panel staff-stack">
    <h2>Add a student</h2>
    <ErrorNotice error={failure} />
    {notice && <Notice kind="success">{notice}</Notice>}
    <form method="post" className="staff-stack" onSubmit={(event) => void save(event)}>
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
              {automatic && Boolean(failure) && <button type="button" className="staff-text-button" onClick={() => void refreshPreview()}>Try another ID</button>}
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
          {profile && <button type="button" className="staff-text-button" onClick={() => { setProfile(undefined); }}>Finish later</button>}
        </div>
      </fieldset>
    </form>
  </section>;
}
