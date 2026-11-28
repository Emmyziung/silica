import { z } from "zod";

import { academicNameSchema, pageSchema } from "../academic.schema.js";

export const catalogEntrySchema = z.strictObject({ name: academicNameSchema });

export const catalogListSchema = pageSchema.extend({
  includeArchived: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
});

export type CatalogList = z.infer<typeof catalogListSchema>;
