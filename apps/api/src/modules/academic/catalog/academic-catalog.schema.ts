import { z } from "zod";

import { academicNameSchema, archiveListSchema, type AcademicArchiveList } from "../academic.schema.js";

export const catalogEntrySchema = z.strictObject({ name: academicNameSchema });
export const classroomSchema = catalogEntrySchema.extend({ parallelGroup: academicNameSchema.nullable().optional() });

export const catalogListSchema = archiveListSchema;

export type CatalogList = AcademicArchiveList;
