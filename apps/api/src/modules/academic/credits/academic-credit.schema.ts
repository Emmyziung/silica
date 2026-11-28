import { z } from "zod";

export const academicCreditGrantSchema = z.strictObject({
  paymentReference: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/u),
  quantity: z.number().int().min(1).max(1_000_000),
});

export type AcademicCreditGrantInput = z.infer<typeof academicCreditGrantSchema>;
