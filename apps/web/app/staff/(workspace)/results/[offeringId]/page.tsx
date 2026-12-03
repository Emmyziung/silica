import { pageNumber } from "../../../../server/session";
import { OfferingRoster } from "../../../offering-roster";

export default async function OfferingPage({ params, searchParams }: {
  params: Promise<{ offeringId: string }>; searchParams: Promise<{ page?: string; participation?: string }>;
}) {
  const [{ offeringId }, { page, participation }] = await Promise.all([params, searchParams]);
  return <OfferingRoster offeringId={offeringId} page={pageNumber(page)} excluded={participation === "excluded"} />;
}
