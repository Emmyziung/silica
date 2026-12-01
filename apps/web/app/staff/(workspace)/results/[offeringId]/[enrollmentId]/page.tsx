import { ResultDetail } from "../../../../result-detail";

export default async function StudentResultPage({ params }: { params: Promise<{ offeringId: string; enrollmentId: string }> }) {
  const { offeringId, enrollmentId } = await params;
  return <ResultDetail offeringId={offeringId} enrollmentId={enrollmentId} />;
}
