import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { createClass, createSubject, setClassSubjects, setClassTeacher } from "../../server/staff-actions";
import { actionData } from "../../server/portal-errors";
import type { Classroom, ClassSubject, StaffProfile, Subject, Term } from "../staff-api";
import { ErrorNotice, Notice } from "../staff-ui";
import { subjectTemplates, type SubjectChoice } from "./class-subject-selection";

const steps = ["Class details", "Subjects", "Class teacher"] as const;

export type ClassDialogData = { classes: Classroom[]; teachers: StaffProfile[]; term: Term | null; subjects: Subject[]; offerings: ClassSubject[] };

export function CreateClassDialog({ classes, teachers, term, subjects: availableSubjects, offerings, onClose }: ClassDialogData & { onClose: () => void }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [parallelGroup, setParallelGroup] = useState("");
  const [chosen, setChosen] = useState<SubjectChoice[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [staffId, setStaffId] = useState("");
  const [newSubject, setNewSubject] = useState("");
  const [added, setAdded] = useState<Subject[]>([]);
  const [saved, setSaved] = useState<Classroom>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const templates = subjectTemplates(classes, offerings);
  const subjects = [...new Map([...availableSubjects, ...added].map((subject) => [subject.id, subject])).values()].sort((a, b) => a.name.localeCompare(b.name));

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => { if (step !== 0) heading.current?.focus(); }, [step]);

  async function addSubject() {
    const subjectName = newSubject.trim();
    if (!subjectName || busy) return;
    setBusy(true);
    setFailure(undefined);
    try {
      const subject = actionData(await createSubject(subjectName));
      setAdded((previous) => [...previous, subject]);
      setChosen((previous) => [...previous, { subjectId: subject.id, optional: false }]);
      setTemplateId("");
      setNewSubject("");
    } catch (problem) {
      setFailure(problem);
    } finally {
      setBusy(false);
    }
  }

  function openClass(classroom: Classroom) {
    onClose();
    router.push(`/staff/classes/${classroom.id}`);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure(undefined);
    if (step < steps.length - 1) {
      if (step === 0 && !name.trim()) {
        setFailure(new Error("Enter a class name."));
        return;
      }
      setStep(step + 1);
      return;
    }

    setBusy(true);
    try {
      const classroom = saved ?? actionData(await createClass(name.trim(), parallelGroup.trim() || null));
      setSaved(classroom);
      if (term && (chosen.length || saved)) actionData(await setClassSubjects(term.id, classroom.id, chosen));
      if (term && staffId) actionData(await setClassTeacher(term.id, classroom.id, staffId));
      openClass(classroom);
    } catch (problem) {
      setFailure(problem);
    } finally {
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className="class-dialog" aria-labelledby="class-dialog-title"
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="class-dialog-header">
      <h2 id="class-dialog-title" ref={heading} tabIndex={-1}>Create class</h2>
      <button className="class-close" type="button" aria-label="Close" disabled={busy} onClick={onClose}>×</button>
      <ol className="class-steps" aria-label="Setup progress">
        {steps.map((label, index) => <li key={label} aria-current={step === index ? "step" : undefined} data-complete={index < step}>{label}</li>)}
      </ol>
    </div>
    <form method="post" onSubmit={(event) => void submit(event)}>
      <div className="class-dialog-body">
        <ErrorNotice error={failure} />
        {saved && <Notice>{saved.name} was created. You can finish setting it up here or open the class.</Notice>}
        <fieldset disabled={busy} className="class-dialog-fields">
          {step === 0 && <>
            <label>Class name<input autoFocus required maxLength={100} placeholder="e.g. JSS 1A" value={name}
              disabled={Boolean(saved)} onChange={(event) => setName(event.target.value)} /></label>
            <label>Year group <span>Optional</span><input maxLength={100} placeholder="e.g. JSS 1" value={parallelGroup}
              disabled={Boolean(saved)} onChange={(event) => setParallelGroup(event.target.value)} /></label>
          </>}
          {step === 1 && (term ? <>
            {templates.length > 0 && <label>Copy subjects from<select value={templateId} onChange={(event) => {
              const selected = templates.find(({ id }) => id === event.target.value);
              if (selected) setChosen(selected.subjects);
              setTemplateId(event.target.value);
            }}>
              <option value="">Choose a class template</option>
              {templates.map(({ id, name: label }) => <option key={id} value={id}>{label}</option>)}
            </select></label>}
            {subjects.length > 0 && <div className="class-subject-options" role="group" aria-label="Subjects offered">
              {subjects.map(({ id, name: label }) => {
                const choice = chosen.find(({ subjectId }) => subjectId === id);
                return <div className="class-subject-option" key={id} data-selected={Boolean(choice)}>
                  <label><input type="checkbox" checked={Boolean(choice)} onChange={(event) => {
                    const checked = event.target.checked;
                    setTemplateId("");
                    setChosen((previous) => checked ? [...previous, { subjectId: id, optional: false }] : previous.filter(({ subjectId }) => subjectId !== id));
                  }} />{label}</label>
                  {choice && <label><input type="checkbox" checked={choice.optional} aria-label={`${label} optional`} onChange={(event) => {
                    const optional = event.target.checked;
                    setTemplateId("");
                    setChosen((previous) => previous.map((item) => item.subjectId === id ? { ...item, optional } : item));
                  }} />Optional</label>}
                </div>;
              })}
            </div>}
            <div className="class-add-subject">
              <label>New subject<input maxLength={100} value={newSubject} placeholder="e.g. Mathematics" onChange={(event) => setNewSubject(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void addSubject(); } }} /></label>
              <button className="class-control class-control-secondary" type="button" disabled={!newSubject.trim()} onClick={() => void addSubject()}>Add subject</button>
            </div>
          </> : <Notice>Activate a term to add subjects to this class.</Notice>)}
          {step === 2 && (term && teachers.length ? <label>Class teacher<select value={staffId} onChange={(event) => setStaffId(event.target.value)}>
            <option value="">Assign later</option>
            {teachers.map(({ id, displayName }) => <option key={id} value={id}>{displayName}</option>)}
          </select></label> : <Notice>{term ? <>There are no registered teachers yet. You can assign one after creating the class. <Link href="/staff/teachers">Go to Teachers</Link></> :
            "Activate a term to assign a class teacher."}</Notice>)}
        </fieldset>
      </div>
      <div className="class-dialog-actions">
        {step > 0 ? <button className="class-control class-control-secondary" type="button" disabled={busy} onClick={() => {
          setStep(step - 1);
          setFailure(undefined);
        }}>Back</button> : <button className="class-control class-control-secondary" type="button" onClick={onClose}>Cancel</button>}
        {saved && <button className="class-control class-control-secondary" type="button" disabled={busy} onClick={() => openClass(saved)}>Open class</button>}
        <button className="class-control class-control-primary" disabled={busy}>
          {busy && step === 2 ? "Saving…" : step === 2 ? saved ? "Finish setup" : "Create class" : "Continue"}
        </button>
      </div>
    </form>
  </dialog>;
}
