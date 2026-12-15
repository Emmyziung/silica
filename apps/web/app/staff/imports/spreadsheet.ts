const maximumRows = 5_000;
const maximumFileSize = 2 * 1024 * 1024;

export async function readSpreadsheet(file: File): Promise<unknown[][]> {
  if (file.size > maximumFileSize) throw new Error("Choose a spreadsheet up to 2 MB.");
  let grid: unknown[][];
  if (file.name.toLowerCase().endsWith(".csv")) {
    const { parse } = await import("csv-parse/browser/esm/sync");
    grid = parse(await file.text(), { bom: true, relax_column_count: true }) as unknown[][];
  } else if (file.name.toLowerCase().endsWith(".xlsx")) {
    const { readSheet } = await import("read-excel-file/browser");
    grid = await readSheet(file);
  } else throw new Error("Choose a CSV or Excel .xlsx file.");
  if (grid.length > maximumRows + 1) throw new Error("Split the spreadsheet into files of up to 5,000 rows.");
  return grid;
}

export function spreadsheetCell(row: unknown[], index: number) {
  return String(row[index] ?? "").trim();
}

export async function downloadSpreadsheet(name: string, rows: (string | number | null)[][]) {
  const { default: writeExcelFile } = await import("write-excel-file/browser");
  const sheet = rows.map((row) => row.map((value) => {
    if (value === null) return null;
    if (typeof value === "number") return { type: Number, value };
    return { type: String, value: value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/gu, "") };
  }));
  await writeExcelFile(sheet, { sheet: "Import template" }).toFile(name + ".xlsx");
}
