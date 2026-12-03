import { pageData, staffContext } from "../../server/session";
import { StaffClasses } from "../classes/staff-classes";
import { StaffResults, type ResultsSearch } from "../staff-results";

export default async function StaffHome({ searchParams }: { searchParams: Promise<ResultsSearch> }) {
  const { identity } = await pageData("staff", staffContext);
  return identity.role === "SCHOOL_ADMIN" ? <StaffClasses /> : <StaffResults base="/staff" search={await searchParams} />;
}
