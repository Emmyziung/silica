import { PublicationHistory, type PublicationSearch } from "../../../../../result-publications";

export default async function ResultHistoryPage({ params, searchParams }: {
  params: Promise<{ offeringId: string; enrollmentId: string }>;
  searchParams: Promise<PublicationSearch>;
}) {
  const [{ offeringId, enrollmentId }, search] = await Promise.all([params, searchParams]);
  return <PublicationHistory offeringId={offeringId} enrollmentId={enrollmentId} search={search} />;
}
