import { OfferingRoster } from "../../../offering-roster";

export default async function OfferingPage({ params }: { params: Promise<{ offeringId: string }> }) {
  const { offeringId } = await params;
  return <OfferingRoster offeringId={offeringId} />;
}
