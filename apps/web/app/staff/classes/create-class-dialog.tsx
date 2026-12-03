import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { createClass, createSubject, setClassSubjects, setClassTeacher } from "../../server/staff-actions";
import { actionData } from "../../server/portal-errors";
import type { Classroom, ClassSubject, StaffProfile, Subject, Term } from "../staff-api";
import { ErrorNotice, Notice } from "../staff-ui";
import { SubjectChoices, TeacherChoices } from "./class-dialog-choices";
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
    close();
    router.push(`/staff/classes/${classroom.id}`);
  }

  function close() {
    dialog.current?.close();
    onClose();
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
    onCancel={(event) => { event.preventDefault(); if (!busy) close(); }}>
    <div className="class-dialog-header">
      <h2 id="class-dialog-title" ref={heading} tabIndex={-1}>Create class</h2>
      <button className="class-close" type="button" aria-label="Close" disabled={busy} onClick={close}>×</button>
      <ol className="class-steps" aria-label="Setup progress">
        {steps.map((label, index) => <li key={label} aria-current={step === index ? "step" : undefined} data-complete={index < step}>{label}</li>)}
      </ol>
    </div>
    <form method="post" onSubmit={(event) => void submit(event)}>
      <div className="class-dialog-body">
        <ErrorNotice error={failure} />
        {saved && <Notice>{saved.name} was created. You can finish setting it up here or open the class.</Notice>}
        <fieldset disabled={busy} className="class-dialog-fields" aria-label={steps[step]}>
          {step === 0 && <>
            <label>Class name<input autoFocus required maxLength={100} placeholder="e.g. JSS 1A" value={name}
              disabled={Boolean(saved)} onChange={(event) => setName(event.target.value)} /></label>
            <label>Year group <span>Optional</span><input maxLength={100} placeholder="e.g. JSS 1" value={parallelGroup}
              disabled={Boolean(saved)} onChange={(event) => setParallelGroup(event.target.value)} /></label>
          </>}
          {step === 1 && (term ? <>
            <SubjectChoices templates={templates} subjects={subjects} chosen={chosen} templateId={templateId}
              onTemplate={(id, combination) => { setTemplateId(id); setChosen(combination); }}
              onSubjects={(selection) => { setTemplateId(""); setChosen(selection); }} />
            <div className="class-add-subject">
              <label>New subject<input maxLength={100} value={newSubject} placeholder="e.g. Mathematics" onChange={(event) => setNewSubject(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void addSubject(); } }} /></label>
              <button className="class-control class-control-secondary" type="button" disabled={!newSubject.trim()} onClick={() => void addSubject()}>Add subject</button>
            </div>
          </> : <Notice>Activate a term to add subjects to this class.</Notice>)}
          {step === 2 && (term && teachers.length ? <TeacherChoices teachers={teachers} value={staffId} onChange={setStaffId} /> :
            <Notice>{term ? <>There are no registered teachers yet. You can assign one after creating the class. <Link href="/staff/teachers">Go to Teachers</Link></> :
            "Activate a term to assign a class teacher."}</Notice>)}
        </fieldset>
      </div>
      <div className="class-dialog-actions">
        {step > 0 ? <button className="class-control class-control-secondary" type="button" disabled={busy} onClick={() => {
          setStep(step - 1);
          setFailure(undefined);
        }}>Back</button> : <button className="class-control class-control-secondary" type="button" onClick={close}>Cancel</button>}
        {saved && <button className="class-control class-control-secondary" type="button" disabled={busy} onClick={() => openClass(saved)}>Open class</button>}
        <button className="class-control class-control-primary" disabled={busy}>
          {busy && step === 2 ? "Saving…" : step === 2 ? saved ? "Finish setup" : "Create class" : "Continue"}
        </button>
      </div>
    </form>
  </dialog>;
}
