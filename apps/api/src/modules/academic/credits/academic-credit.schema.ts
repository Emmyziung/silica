import { z } from "zod";
import { billingCreditGrantPrefix, billingReferencePrefix } from "../../billing/billing-references.js";

export const academicCreditGrantSchema = z.strictObject({
  paymentReference: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/u)
    .refine((reference) => ![billingCreditGrantPrefix, billingReferencePrefix].some((prefix) => reference.toLowerCase().startsWith(prefix))),
  quantity: z.number().int().min(1).max(1_000_000),
  reason: z.string().trim().min(4).max(1000).optional(),
});

export type AcademicCreditGrantInput = z.infer<typeof academicCreditGrantSchema>;
