import { classCardPath } from "../../../../../report-cards/card-api";
import { csvReportExport, csvRows, xlsxReportExport, type CardExport } from "../../../../../report-cards/card-export";
import { PortalError, read, readFresh } from "../../../../../server/express";
import { uuid } from "../../../../../server/action-support";

const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
type CsvPage = CardExport & { nextCursor: string | null; asOf: string };

async function streamCsv(path: string, request: Request) {
  const cancellation = new AbortController();
  const signal = AbortSignal.any([request.signal, cancellation.signal]);
  const first = await readFresh<CsvPage>(path, signal);
  const encoder = new TextEncoder();
  let cursor = first.nextCursor;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(csvReportExport(first)));
      if (!cursor) controller.close();
    },
    async pull(controller) {
      if (!cursor) return;
      const page = await readFresh<CsvPage>(path + "?" + new URLSearchParams({ cursor, asOf: first.asOf }), signal);
      if (signal.aborted) return;
      if (page.rows.length) controller.enqueue(encoder.encode(csvRows(page.rows)));
      cursor = page.nextCursor;
      if (!cursor) controller.close();
    },
    cancel() {
      cancellation.abort();
    },
  });
}

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const kind = query.get("kind");
  const format = query.get("format");
  if ((kind !== "results" && kind !== "roster") || (format !== "csv" && format !== "xlsx")) {
    return new Response("Choose a report export and format.", { status: 400, headers: privateHeaders });
  }
  try {
    const path = classCardPath(uuid(query.get("term")), uuid(query.get("classId"))) + "/exports/" + kind;
    const csv = format === "csv";
    const body = csv ? await streamCsv(path + "/csv-page", request) :
      await xlsxReportExport(await read<CardExport>(path + "?format=xlsx"), kind === "results" ? "Published results" : "Class roster");
    return new Response(body, { headers: {
      ...privateHeaders,
      "Content-Disposition": `attachment; filename="${kind === "results" ? "published-results" : "class-roster"}.${format}"`,
      "Content-Type": csv ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    } });
  } catch (error) {
    if (!(error instanceof PortalError)) throw error;
    return new Response(error.message, { status: error.status, headers: privateHeaders });
  }
}
