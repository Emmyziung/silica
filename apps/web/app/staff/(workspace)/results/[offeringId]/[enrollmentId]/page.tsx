import { ResultDetail } from "../../../../result-detail";

export default async function StudentResultPage({ params, searchParams }: {
  params: Promise<{ offeringId: string; enrollmentId: string }>; searchParams: Promise<{ term?: string }>;
}) {
  const [{ offeringId, enrollmentId }, { term }] = await Promise.all([params, searchParams]);
  return <ResultDetail offeringId={offeringId} enrollmentId={enrollmentId} selectedTerm={term} />;
}
