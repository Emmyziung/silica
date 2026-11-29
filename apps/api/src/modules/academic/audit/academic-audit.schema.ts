import { z } from "zod";

import { academicIdSchema, pageSchema } from "../academic.schema.js";
import { academicAuditActions, academicAuditEntityTypes } from "./academic-audit.types.js";

const dateTime = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

export const academicAuditQuerySchema = pageSchema.extend({
  action: z.enum(academicAuditActions).optional(),
  entityType: z.enum(academicAuditEntityTypes).optional(),
  entityId: academicIdSchema.toLowerCase().optional(),
  from: dateTime.optional(),
  to: dateTime.optional(),
}).refine(({ from, to }) => !from || !to || from < to, { message: "The start must precede the end." });

export type AcademicAuditQuery = z.infer<typeof academicAuditQuerySchema>;
