import { studentCardPath } from "../../../../report-cards/card-api";
import { familyCardPdf } from "../../../../report-cards/family-card";

export async function GET(request: Request, { params }: { params: Promise<{ enrollmentId: string }> }) {
  const { enrollmentId } = await params;
  return familyCardPdf(() => studentCardPath, enrollmentId, request);
}
