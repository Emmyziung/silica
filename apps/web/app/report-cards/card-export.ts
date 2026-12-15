import "server-only";
import writeExcelFile from "write-excel-file/node";

export type CardExport = { columns: string[]; rows: (string | number)[][] };

function csvCell(value: string | number) {
  if (typeof value === "number") return String(value);
  const text = /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/u.test(value) ? "'" + value : value;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function csvRows(rows: CardExport["rows"]) {
  return rows.length ? rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n" : "";
}

export function csvReportExport({ columns, rows }: CardExport) {
  return "\uFEFF" + csvRows([columns, ...rows]);
}

export async function xlsxReportExport({ columns, rows }: CardExport, name: string) {
  const sheet = [
    columns.map((value) => ({ value, type: String, fontWeight: "bold" as const })),
    ...rows.map((row) => row.map((value) => typeof value === "number" ? { value, type: Number } :
      { value: value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/gu, ""), type: String })),
  ];
  return new Uint8Array(await writeExcelFile(sheet, { sheet: name }).toBuffer());
}
