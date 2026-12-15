import Link from "next/link";

import { all, list, read } from "../../../server/express";
import { pageData, staffContext } from "../../../server/session";
import type {
  AcademicSession,
  ClassSubject,
  Classroom,
  CreditActivation,
  CreditBalance,
  Enrollment,
  GradingConfiguration,
  Student,
  Subject,
  TeachingAssignment,
  Term,
} from "../../staff-api";
import { termPath } from "../../staff-api";
import { Notice } from "../../staff-ui";
import { AcademicCalendar } from "./academic-calendar";
import { schemePath, type AssessmentScheme, type GradingScheme } from "./scheme-data";
import { SchemeManagement } from "./scheme-management";
import styles from "./setup.module.css";
import type { StaffUser } from "./staff-user-data";
import { StaffUsers, type StaffUsersSearch } from "./staff-users";
import { TermGrading } from "./term-grading";

type Readiness = "ready" | "attention" | "not-started";
type SetupItem = {
  id: string;
  title: string;
  description: string;
  detail: string;
  status: Readiness;
  action: { href: string; label: string };
};

const statusLabel: Record<Readiness, string> = {
  ready: "Ready",
  attention: "Needs attention",
  "not-started": "Not started",
};

function progressStatus(ready: boolean, started: boolean): Readiness {
  return ready ? "ready" : started ? "attention" : "not-started";
}

export default async function SchoolSetupPage({ searchParams }: { searchParams: Promise<StaffUsersSearch & { gradingTerm?: string | string[] }> }) {
  const { identity, term, school } = await pageData("staff", staffContext);
  if (identity.role !== "SCHOOL_ADMIN") return <Notice>School setup is available to school administrators.</Notice>;

  const activeTermPath = term ? termPath(term.id) : undefined;
  const [sessions, terms, classes, subjects, staff, assessmentSchemes, gradingSchemes,
    enrollments, gradingConfigurations, creditActivations, creditBalance, offerings, assignments, studentProfiles] = await pageData("staff", () => Promise.all([
    all<AcademicSession>("academic/sessions"),
    all<Term>("academic/terms"),
    all<Classroom>("academic/classes"),
    all<Subject>("academic/subjects"),
    all<StaffUser>("users"),
    all<AssessmentScheme>(schemePath("assessment")),
    all<GradingScheme>(schemePath("grading")),
    activeTermPath ? all<Enrollment>(activeTermPath + "/enrollments") : [],
    activeTermPath ? all<GradingConfiguration>(activeTermPath + "/grading-configuration") : [],
    activeTermPath ? all<CreditActivation>(activeTermPath + "/credits/students") : [],
    activeTermPath ? read<CreditBalance>(activeTermPath + "/credits") : null,
    activeTermPath ? all<ClassSubject>(activeTermPath + "/subject-offerings") : [],
    activeTermPath ? all<TeachingAssignment>(activeTermPath + "/assignments") : [],
    list<Pick<Student, "id">>("academic/students", 1, 1),
  ]));

  const activeEnrollments = enrollments.filter(({ endedAt }) => !endedAt);
  const creditedStudents = new Set(creditActivations.map(({ studentId }) => studentId));
  const creditedCount = activeEnrollments.filter(({ studentId }) => creditedStudents.has(studentId)).length;
  const fullyCredited = activeEnrollments.length > 0 && creditedCount === activeEnrollments.length;
  const defaultGrading = gradingConfigurations.some(({ classId, subjectId, assessmentSchemeId, gradingSchemeId }) =>
    classId === null && subjectId === null && assessmentSchemeId !== null && gradingSchemeId !== null);
  const publishedAssessment = assessmentSchemes.some(({ publishedAt }) => publishedAt !== null);
  const publishedGrading = gradingSchemes.some(({ publishedAt }) => publishedAt !== null);
  const search = await searchParams;
  const { gradingTerm } = search;
  const selectedTerm = terms.find(({ id }) => id === gradingTerm) ?? term ??
    terms.find(({ status }) => status === "DRAFT") ?? terms.at(-1);
  const classIds = new Set(classes.map(({ id }) => id));
  const subjectIds = new Set(subjects.map(({ id }) => id));
  const enrolledClasses = new Set(activeEnrollments.map(({ classId }) => classId));
  const currentOfferings = offerings.filter(({ classId, subjectId }) => classIds.has(classId) && subjectIds.has(subjectId));
  const classesWithSubjects = new Set(currentOfferings.map(({ classId }) => classId));
  const structureReady = currentOfferings.length > 0 && [...enrolledClasses].every((id) => classesWithSubjects.has(id));
  const activeStaffIds = new Set(staff.flatMap(({ status, academicStaff }) => status === "ACTIVE" && academicStaff ? [academicStaff.id] : []));
  const pendingTeachers = staff.filter(({ status, role }) => status === "INVITED" && role === "TEACHER").length;
  const assignedOfferingIds = new Set(assignments.flatMap(({ endedAt, staffId, subjectOfferingId }) =>
    !endedAt && activeStaffIds.has(staffId) && subjectOfferingId ? [subjectOfferingId] : []));
  const requiredOfferings = enrolledClasses.size ? currentOfferings.filter(({ classId }) => enrolledClasses.has(classId)) : currentOfferings;
  const needsTeacher = requiredOfferings.filter(({ id }) => !assignedOfferingIds.has(id)).length;
  const teachersReady = structureReady && requiredOfferings.length > 0 && needsTeacher === 0;
  const availableCredits = creditBalance?.available ?? 0;
  const creditShortfall = Math.max(0, activeEnrollments.length - creditedCount - availableCredits);

  const items: SetupItem[] = [
    {
      id: "calendar",
      title: "Academic calendar",
      description: "Create academic sessions and terms, then activate the term your school is working in.",
      detail: term ? `${term.name} is active.` : terms.some(({ status }) => status === "DRAFT") ?
        "A draft term is available to activate." : sessions.length ? "Schedule a term in an academic session." : "Create the first academic session.",
      status: progressStatus(Boolean(term), sessions.length > 0 || terms.length > 0),
      action: { href: "#academic-calendar", label: term ? "Manage calendar" : "Set up calendar" },
    },
    {
      id: "structure",
      title: "Classes and subjects",
      description: "Build the academic structure used for enrollment, assignments, and results.",
      detail: structureReady ? "Subjects are assigned to classes in the active term." :
        !classes.length || !subjects.length ? "Create classes and subjects." :
          term ? "Add subjects to classes with enrolled students for the active term." : "Activate a term to assign subjects to classes.",
      status: progressStatus(structureReady, classes.length > 0 || subjects.length > 0),
      action: classes.length && subjects.length && !term ? { href: "#academic-calendar", label: "Open calendar" } :
        { href: "/staff/classes", label: structureReady ? "Review classes" : "Set up classes" },
    },
    {
      id: "grading",
      title: "Assessment and grading",
      description: "Publish the school’s mark structure and grade bands, then apply them to the active term.",
      detail: defaultGrading ? "The active term has school-wide assessment and grading rules." :
        publishedAssessment && publishedGrading ? term ? "Assign both published schemes as school-wide defaults." :
          "Published schemes are available. Activate a term to complete grading setup." : "Publish an assessment scheme and a grading scheme.",
      status: progressStatus(defaultGrading, assessmentSchemes.length > 0 || gradingSchemes.length > 0 || gradingConfigurations.length > 0),
      action: publishedAssessment && publishedGrading ?
        { href: term ? "/staff/setup#term-grading" : "#academic-calendar", label: term ? "Configure active term" : "Open calendar" } :
        { href: "#grading-management", label: "Manage schemes" },
    },
    {
      id: "users",
      title: "Teachers and school users",
      description: "Invite staff and make sure teaching responsibilities can be assigned.",
      detail: teachersReady ? "Active staff are assigned to the subjects needed for result entry." :
        activeStaffIds.size ? structureReady ? `${needsTeacher} subject ${needsTeacher === 1 ? "offering needs" : "offerings need"} an active teacher.` :
          "Add subjects to classes in the active term before assigning teachers." :
          pendingTeachers ? "A teacher must accept their invitation and activate their account." : "Invite a teacher to create a teaching profile.",
      status: progressStatus(teachersReady, activeStaffIds.size > 0 || pendingTeachers > 0),
      action: activeStaffIds.size ? structureReady ? { href: "/staff/teachers", label: "Manage teaching assignments" } :
        { href: "/staff/classes", label: "Set up class subjects" } :
        { href: "#school-users", label: "Manage staff accounts" },
    },
    {
      id: "enrollment",
      title: "Student enrollment",
      description: "Add student profiles and place students in classes for the active term.",
      detail: term ? `${activeEnrollments.length} ${activeEnrollments.length === 1 ? "student is" : "students are"} actively enrolled.` : "An active term is required before students can be enrolled.",
      status: progressStatus(activeEnrollments.length > 0, studentProfiles.meta.total > 0),
      action: { href: "/staff/students", label: activeEnrollments.length > 0 ? "Review students" : "Enroll students" },
    },
    {
      id: "credits",
      title: "Result credits",
      description: "Allocate one term credit to every student who will receive results.",
      detail: !term ? "An active term is required before credits can be managed." :
        activeEnrollments.length === 0 ? "Enroll students before allocating credits." : fullyCredited ? "Every enrolled student has a term credit." :
          `${creditedCount} of ${activeEnrollments.length} enrolled students have a credit. ${creditShortfall ?
            `${creditShortfall} more ${creditShortfall === 1 ? "credit is" : "credits are"} needed to cover everyone.` :
            `${availableCredits} school credits are available to allocate.`}`,
      status: progressStatus(fullyCredited, activeEnrollments.length > 0 || (creditBalance?.purchased ?? 0) > 0),
      action: { href: "/staff/credits", label: fullyCredited ? "Review credits" : "Manage credits" },
    },
  ];
  const ready = items.filter(({ status }) => status === "ready").length;

  return <div className="staff-stack staff-page">
    <header className="staff-page-heading">
      <div><p className="staff-kicker">Administration</p><h1>School setup</h1>
        <p>See what is ready for result entry and continue from the next incomplete step.</p></div>
      <p className={styles.summary} aria-label={`${ready} of ${items.length} setup areas ready`}>
        <strong>{ready}/{items.length}</strong><span>areas ready</span>
      </p>
    </header>

    <nav className={styles.sections} aria-label="School setup sections">
      <a href="#academic-calendar">Calendar</a><a href="#structure">Structure</a><a href="#grading-management">Grading</a>
      <a href="#term-grading">Term rules</a>
      <a href="#school-users">Users</a><a href="#enrollment">Enrollment</a><a href="#credits">Credits</a>
    </nav>

    {ready === items.length ? <Notice kind="success">This school has the core setup required for result entry.</Notice> :
      <Notice>Complete the remaining areas below. A section becomes ready only when the records needed for result entry are in place.</Notice>}

    <ol className={styles.grid} aria-label="Setup readiness">
      {items.map((item) => <li className={styles.card} data-status={item.status} id={item.id} key={item.id}>
        <div><span className={styles.status}>{statusLabel[item.status]}</span></div>
        <div className={styles.cardBody}><h2>{item.title}</h2><p>{item.description}</p><p className={styles.detail}>{item.detail}</p></div>
        <Link prefetch={false} className="staff-button staff-button-secondary" href={item.action.href}>{item.action.label}</Link>
      </li>)}
    </ol>

    <AcademicCalendar sessions={sessions} terms={terms} activeTermId={term?.id} />
    <SchemeManagement assessments={assessmentSchemes} grading={gradingSchemes} />
    <TermGrading term={selectedTerm} terms={terms} assessments={assessmentSchemes} grading={gradingSchemes} />
    <StaffUsers search={search} currentUserId={identity.userId} timezone={school.timezone} />
  </div>;
}
