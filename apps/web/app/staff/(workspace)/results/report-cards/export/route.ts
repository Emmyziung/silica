import { classCardPath } from "../../../../../report-cards/card-api";
import { csvReportExport, xlsxReportExport, type CardExport } from "../../../../../report-cards/card-export";
import { PortalError, read } from "../../../../../server/express";
import { uuid } from "../../../../../server/action-support";

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const kind = query.get("kind");
  const format = query.get("format");
  const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  if ((kind !== "results" && kind !== "roster") || (format !== "csv" && format !== "xlsx")) {
    return new Response("Choose a report export and format.", { status: 400, headers: privateHeaders });
  }
  try {
    const path = classCardPath(uuid(query.get("term")), uuid(query.get("classId")));
    const data = await read<CardExport>(path + "/exports/" + kind + "?format=" + format);
    const csv = format === "csv";
    return new Response(csv ? csvReportExport(data) : await xlsxReportExport(data, kind === "results" ? "Published results" : "Class roster"), {
      headers: { ...privateHeaders,
        "Content-Disposition": `attachment; filename="${kind === "results" ? "published-results" : "class-roster"}.${format}"`,
        "Content-Type": csv ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
    });
  } catch (error) {
    if (!(error instanceof PortalError)) throw error;
    return new Response(error.message, { status: error.status, headers: privateHeaders });
  }
}
