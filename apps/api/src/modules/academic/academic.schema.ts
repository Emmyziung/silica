import { z } from "zod";

export const academicIdSchema = z.uuid();

export const pageSchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type AcademicPage = z.infer<typeof pageSchema>;

export function pageWindow({ page, pageSize }: AcademicPage) {
  return { skip: (page - 1) * pageSize, take: pageSize };
}

export const academicNameSchema = z.string().trim().min(1).max(100);

export const emptyActionSchema = z.strictObject({});
