import { guardianCardPath } from "../../../../../report-cards/card-api";
import { familyCardPdf } from "../../../../../report-cards/family-card";
import { uuid } from "../../../../../server/action-support";

export async function GET(request: Request, { params }: { params: Promise<{ studentId: string; enrollmentId: string }> }) {
  const { studentId, enrollmentId } = await params;
  return familyCardPdf(() => guardianCardPath(uuid(studentId)), enrollmentId, request);
}
