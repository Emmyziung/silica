import { all } from "../../../server/express";
import { pageData, staffContext } from "../../../server/session";
import { termPath } from "../../staff-api";
import type { Classroom, ClassSubject, StaffProfile, Subject } from "../../staff-api";
import { Notice } from "../../staff-ui";
import { TeacherManagement } from "./teacher-management";

export default async function TeachersPage() {
  const { identity, term } = await pageData("staff", staffContext);
  if (identity.role !== "SCHOOL_ADMIN") return <Notice>Teacher setup is available to school administrators.</Notice>;
  const [teachers, classes, subjects, offerings] = await pageData("staff", () => Promise.all([
    all<StaffProfile>("academic/staff"), all<Classroom>("academic/classes"), all<Subject>("academic/subjects"),
    term ? all<ClassSubject>(termPath(term.id) + "/subject-offerings") : [],
  ]));
  return <TeacherManagement termId={term?.id} data={{ teachers, classes, subjects, offerings }} />;
}
