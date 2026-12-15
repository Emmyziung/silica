import { z } from "zod";
import { academicIdSchema } from "../academic.schema.js";
import { academicResultWriteSchema } from "../results/academic-result.schema.js";
import { importStudent } from "../students/student-import.service.js";

const marksTarget = z.strictObject({ kind: z.literal("MARKS"), termId: academicIdSchema, offeringId: academicIdSchema });
const studentsTarget = z.strictObject({ kind: z.literal("STUDENTS"), termId: academicIdSchema });
export const importTarget = z.discriminatedUnion("kind", [marksTarget, studentsTarget]);
export type ImportTarget = z.infer<typeof importTarget>;

const jobFields = { id: z.uuidv4(), expectedRows: z.number().int().min(1).max(5000) };
export const createImportSchema = z.discriminatedUnion("kind", [marksTarget.extend(jobFields), studentsTarget.extend(jobFields)]);
export const importRowsSchema = z.strictObject({
  rows: z.array(z.strictObject({ number: z.number().int().min(2).max(100_000), input: z.unknown() })).min(1).max(20)
    .refine((rows) => new Set(rows.map(({ number }) => number)).size === rows.length, "Each spreadsheet row can appear once per request."),
});
export type ImportInputRow = z.infer<typeof importRowsSchema>["rows"][number];
export const importPreviewSchema = z.strictObject({ target: importTarget, rows: importRowsSchema.shape.rows });
export const marksImportRow = academicResultWriteSchema.extend({ enrollmentId: academicIdSchema })
  .refine(({ scores }) => scores.length > 0, "Enter at least one mark.");
export const studentImportRow = z.strictObject({ key: z.uuidv4(), classId: academicIdSchema, student: importStudent });
