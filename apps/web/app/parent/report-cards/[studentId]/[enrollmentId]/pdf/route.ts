import { guardianCardPath, type IssuedCard } from "../../../../../report-cards/card-api";
import { reportCardPdfResponse } from "../../../../../report-cards/card-pdf-download";
import { invalid, uuid } from "../../../../../server/action-support";
import { read } from "../../../../../server/express";

export async function GET(request: Request, { params }: { params: Promise<{ studentId: string; enrollmentId: string }> }) {
  const { studentId, enrollmentId } = await params;
  const version = new URL(request.url).searchParams.get("version");
  return reportCardPdfResponse("student-report-card.pdf", async () => {
    if (!version || !/^[1-9]\d{0,9}$/u.test(version)) invalid("Open the current report card before downloading.");
    return [await read<IssuedCard & { logo?: string }>(
      guardianCardPath(uuid(studentId)) + "/" + uuid(enrollmentId) + "?download=pdf&version=" + version,
    )];
  });
}
