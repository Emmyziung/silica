import { downloadSpreadsheet, readSpreadsheet } from "../imports/spreadsheet";

type StudentImport = { firstName: string; middleName?: string; lastName: string; admissionNumber?: string; parentEmail?: string };
export type ImportRow = { key: string; number: number; className: string; student: StudentImport };

const headings = {
  firstName: ["firstname", "givenname"], middleName: ["middlename", "othername"], lastName: ["lastname", "surname", "familyname"],
  admissionNumber: ["id", "idnumber", "admissionnumber", "admissionno", "studentid"], parentEmail: ["email", "parentemail"],
  className: ["class", "classname"],
};

export async function readStudentSpreadsheet(file: File): Promise<ImportRow[]> {
  const grid = await readSpreadsheet(file);
  const [ header, ...records ] = grid;
  const names = (header ?? []).map((value) => String(value ?? "").trim().toLowerCase().replace(/[^a-z]/gu, ""));
  const index = (choices: string[]) => names.findIndex((name) => choices.includes(name));
  const first = index(headings.firstName);
  const last = index(headings.lastName);
  if (first === -1 || last === -1) throw new Error("The first row must include First name and Last name columns.");
  const middle = index(headings.middleName);
  const identifier = index(headings.admissionNumber);
  const email = index(headings.parentEmail);
  const classroom = index(headings.className);
  const cell = (row: unknown[], column: number) => String(row[column] ?? "").trim();
  const rows = records.flatMap((row, offset) => {
    if (!row.some((value) => String(value ?? "").trim())) return [];
    const middleName = cell(row, middle);
    const admissionNumber = cell(row, identifier);
    const parentEmail = cell(row, email);
    return [{ key: crypto.randomUUID(), number: offset + 2, className: cell(row, classroom), student: { firstName: cell(row, first), lastName: cell(row, last),
      ...(middleName ? { middleName } : {}), ...(admissionNumber ? { admissionNumber } : {}), ...(parentEmail ? { parentEmail } : {}),
    } }];
  });
  if (!rows.length) throw new Error("The spreadsheet has no students to import.");
  return rows;
}


export function downloadStudentTemplate() {
  return downloadSpreadsheet("student-roster-template", [["First name", "Middle name", "Last name", "ID number", "Class", "Parent email"]]);
}
