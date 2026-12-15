import { notFound } from "next/navigation";
import { FamilyResults, type FamilyResultsData } from "../family-results";
import { ChildPicker } from "./child-picker";
import { studentName, type School, type Student } from "../staff/staff-api";
import { read } from "../server/express";
import { pageData, requireIdentity } from "../server/session";

export default async function ParentResults({ searchParams }: { searchParams: Promise<{ student?: string; term?: string }> }) {
  const { student, term } = await searchParams;
  const { children, selected, results, school } = await pageData("parent", async () => {
    await requireIdentity("parent");
    const [children, school] = await Promise.all([read<Student[]>("guardian/students"), read<School>("tenant")]);
    const selected = student ? children.find(({ id }) => id === student) : children[0];
    if (student && !selected) notFound();
    const results = selected ? await read<FamilyResultsData>(
      "guardian/students/" + selected.id + "/published" + (term ? "?" + new URLSearchParams({ term }) : ""),
    ) : null;
    return { children, selected, results, school };
  });
  return <FamilyResults portal="parent" data={results} timezone={school.timezone}>
    {selected && <div className="staff-panel"><ChildPicker student={selected.id}
      children={children.map((child) => ({ id: child.id, name: studentName(child) }))} /></div>}
  </FamilyResults>;
}
