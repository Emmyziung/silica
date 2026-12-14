import { StaffClassDetail } from "../../../classes/staff-class-detail";
import { pageNumber } from "../../../../server/session";

export default async function StaffClassPage({ params, searchParams }: {
  params: Promise<{ classId: string }>; searchParams: Promise<{ page?: string; term?: string }>;
}) {
  const [{ classId }, { page, term }] = await Promise.all([params, searchParams]);
  return <StaffClassDetail classId={classId} page={pageNumber(page)} selectedTerm={term} />;
}
