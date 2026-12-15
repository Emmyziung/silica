import { studentCardPath } from "../../../report-cards/card-api";
import { FamilyCard } from "../../../report-cards/family-card";

export default async function StudentReportCard({ params, searchParams }: {
  params: Promise<{ enrollmentId: string }>; searchParams: Promise<{ version?: string; term?: string }>;
}) {
  const { enrollmentId } = await params;
  const { version, term } = await searchParams;
  const back = "/student" + (typeof term === "string" ? "?" + new URLSearchParams({ term }) : "");
  return <FamilyCard portal="student" base={studentCardPath} enrollmentId={enrollmentId} version={version} back={back} />;
}
