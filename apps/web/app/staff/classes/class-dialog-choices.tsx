import type { StaffProfile, Subject } from "../staff-api";
import { StaffIcon } from "../staff-icon";
import type { SubjectChoice, subjectTemplates } from "./class-subject-selection";

export function SubjectChoices({ templates, subjects, chosen, templateId, onTemplate, onSubjects }: {
  templates: ReturnType<typeof subjectTemplates>;
  subjects: Subject[];
  chosen: SubjectChoice[];
  templateId: string;
  onTemplate: (id: string, subjects: SubjectChoice[]) => void;
  onSubjects: (subjects: SubjectChoice[]) => void;
}) {
  return <>
    {templates.length > 0 && <section aria-labelledby="class-templates-heading">
      <h3 id="class-templates-heading" className="class-choice-heading">Copy subjects from</h3>
      <div className="class-template-options">
        {templates.map(({ id, name, subjects: combination }, index) => <button type="button" className="class-template"
          key={id} data-tone={index % 5} aria-pressed={templateId === id} onClick={() => onTemplate(id, combination)}>
          <span className="class-card-book"><StaffIcon name="book" /></span>
          <span><strong>{name}</strong><small>{combination.length} {combination.length === 1 ? "subject" : "subjects"}</small></span>
        </button>)}
      </div>
    </section>}
    {subjects.length > 0 && <section aria-labelledby="class-subjects-heading">
      <div className="class-choice-heading">
        <h3 id="class-subjects-heading">Subjects offered</h3><span aria-live="polite">{chosen.length} selected</span>
      </div>
      <div className="class-subject-options">
        {subjects.map(({ id, name }) => {
          const choice = chosen.find(({ subjectId }) => subjectId === id);
          return <div className="class-subject-option" key={id} data-selected={Boolean(choice)}>
            <label><input type="checkbox" checked={Boolean(choice)} onChange={(event) => {
              onSubjects(event.target.checked ? [...chosen, { subjectId: id, optional: false }] : chosen.filter(({ subjectId }) => subjectId !== id));
            }} />{name}</label>
            {choice && <label className="class-option-elective"><input type="checkbox" checked={choice.optional} aria-label={`${name} optional`}
              onChange={(event) => onSubjects(chosen.map((item) => item.subjectId === id ? { ...item, optional: event.target.checked } : item))} />Optional</label>}
          </div>;
        })}
      </div>
    </section>}
  </>;
}

export function TeacherChoices({ teachers, value, onChange }: {
  teachers: StaffProfile[];
  value: string;
  onChange: (id: string) => void;
}) {
  return <fieldset className="class-teacher-options">
    <legend className="class-choice-heading">Registered teachers</legend>
    {teachers.map(({ id, displayName }, index) => <label className="class-teacher-option" data-tone={index % 5} key={id}>
      <input type="radio" name="class-teacher" checked={value === id} onChange={() => onChange(id)} />
      <span className="class-teacher-avatar" aria-hidden="true">{displayName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("")}</span>
      {displayName}
    </label>)}
    <label className="class-teacher-option"><input type="radio" name="class-teacher" checked={!value} onChange={() => onChange("")} />Assign later</label>
  </fieldset>;
}
