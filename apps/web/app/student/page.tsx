import { FamilyResults, type FamilyResultsData } from "../family-results";
import { read } from "../server/express";
import { pageData, requireIdentity } from "../server/session";
import type { School } from "../staff/staff-api";

export default async function StudentResults({ searchParams }: { searchParams: Promise<{ term?: string }> }) {
  const { term } = await searchParams;
  const [data, school] = await pageData("student", async () => {
    await requireIdentity("student");
    return Promise.all([
      read<FamilyResultsData | null>("student/published" + (term ? "?" + new URLSearchParams({ term }) : "")),
      read<School>("tenant"),
    ]);
  });
  return <FamilyResults portal="student" data={data} timezone={school.timezone} />;
}
