import { pageNumber } from "../../../../server/session";
import { OfferingRoster } from "../../../offering-roster";

export default async function OfferingPage({ params, searchParams }: {
  params: Promise<{ offeringId: string }>; searchParams: Promise<{ page?: string; participation?: string; term?: string }>;
}) {
  const [{ offeringId }, { page, participation, term }] = await Promise.all([params, searchParams]);
  return <OfferingRoster offeringId={offeringId} page={pageNumber(page)} excluded={participation === "excluded"}
    lateEntry={participation === "late-entry"} selectedTerm={term} />;
}
