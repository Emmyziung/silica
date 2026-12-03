import { StaffResults, type ResultsSearch } from "../../staff-results";

export default async function ResultsPage({ searchParams }: { searchParams: Promise<ResultsSearch> }) {
  return <StaffResults base="/staff/results" search={await searchParams} />;
}
