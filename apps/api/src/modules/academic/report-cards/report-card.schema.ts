import { z } from "zod";
import { academicIdSchema } from "../academic.schema.js";
import { gradingDefinitionSchema } from "../grading/academic-grading.schema.js";

export const cardClassSchema = z.object({ termId: academicIdSchema, classId: academicIdSchema });
export const cardStudentSchema = cardClassSchema.extend({ enrollmentId: academicIdSchema });
export const cardVersionSchema = z.coerce.number().int().min(1).max(2_147_483_647);
export const cardReferenceSchema = z.object({ enrollmentId: academicIdSchema, version: cardVersionSchema });
export const cardIssueSchema = z.strictObject({ preview: z.string().regex(/^[a-f0-9]{64}$/u) });

const signatory = z.strictObject({
  name: z.string().trim().max(100),
  title: z.string().trim().max(100),
  signatureLine: z.boolean(),
});

export const cardSettingsSchema = z.strictObject({
  address: z.string().trim().max(250),
  contact: z.string().trim().max(180),
  showTeacherComment: z.boolean(),
  showPrincipalComment: z.boolean(),
  teacherSignatory: signatory,
  principalSignatory: signatory,
  showPosition: z.boolean(),
});

export const defaultCardSettings = {
  address: "", contact: "", showTeacherComment: true, showPrincipalComment: true,
  teacherSignatory: { name: "", title: "Class teacher", signatureLine: true },
  principalSignatory: { name: "", title: "School head", signatureLine: true },
  showPosition: false,
} satisfies CardSettings;

export const cardCommentsSchema = z.strictObject({
  teacher: z.string().trim().max(500),
  principal: z.string().trim().max(500),
});

const subjectSchema = z.object({
  resultId: academicIdSchema,
  version: cardVersionSchema,
  name: z.string(),
  components: z.array(z.object({ name: z.string(), maximum: z.number(), score: z.number().nullable() })),
  totalHundredths: z.number().int(),
  grade: z.string(),
  grading: gradingDefinitionSchema.extend({ name: z.string(), id: academicIdSchema }),
});

export const cardSnapshotSchema = z.object({
  templateVersion: z.literal(1),
  school: z.object({ name: z.string(), timezone: z.string(), address: z.string(), contact: z.string(), logoId: academicIdSchema.nullable() }),
  student: z.object({ firstName: z.string(), middleName: z.string().nullable(), lastName: z.string(), admissionNumber: z.string() }),
  classroom: z.string(),
  term: z.string(),
  session: z.string(),
  subjects: z.array(subjectSchema).min(1),
  averageHundredths: z.number().int(),
  position: z.object({ rank: z.number().int(), size: z.number().int() }).nullable(),
  comments: z.object({ teacher: z.string().nullable(), principal: z.string().nullable() }),
  signatories: z.array(signatory),
});

export type CardClass = z.infer<typeof cardClassSchema>;
export type CardStudent = z.infer<typeof cardStudentSchema>;
export type CardSettings = z.infer<typeof cardSettingsSchema>;
export type CardComments = z.infer<typeof cardCommentsSchema>;
export type CardSnapshot = z.infer<typeof cardSnapshotSchema>;
export type CardReference = z.infer<typeof cardReferenceSchema>;
