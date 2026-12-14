import "server-only";

import { PortalError } from "../server/express";
import { renderReportCardPdf, type PrintableCard } from "./render-report-card-pdf";

const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export async function reportCardPdfResponse(fileName: string, loadCards: () => Promise<PrintableCard[]>) {
  try {
    const cards = await loadCards();
    const pdf = await renderReportCardPdf(cards);
    return new Response(pdf, { headers: {
      ...privateHeaders, "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${fileName}"`,
    } });
  } catch (error) {
    if (error instanceof PortalError) return new Response(error.message, { status: error.status, headers: privateHeaders });
    console.error("Report card PDF render failed", error instanceof Error ? error.message : "Unknown render error");
    return new Response("The PDF could not be prepared. Try again or print the report card from the browser.", {
      status: 503, headers: privateHeaders,
    });
  }
}
