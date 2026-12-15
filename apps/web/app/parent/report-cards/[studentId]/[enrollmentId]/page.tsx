import { guardianCardPath } from "../../../../report-cards/card-api";
import { FamilyCard } from "../../../../report-cards/family-card";

export default async function ParentReportCard({ params, searchParams }: {
  params: Promise<{ studentId: string; enrollmentId: string }>; searchParams: Promise<{ version?: string; term?: string }>;
}) {
  const { studentId, enrollmentId } = await params;
  const { version, term } = await searchParams;
  const back = "/parent?" + new URLSearchParams({ student: studentId, ...(typeof term === "string" ? { term } : {}) });
  return <FamilyCard portal="parent" base={guardianCardPath(studentId)} enrollmentId={enrollmentId} version={version} back={back} />;
}
