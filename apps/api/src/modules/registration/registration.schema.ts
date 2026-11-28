import { z } from "zod";

import { passwordSchema } from "../auth/password/password.schema.js";
import { schoolSlugSchema } from "../schools/school.schema.js";
import { userEmailSchema } from "../users/user-identity.schema.js";

const schoolNameSchema = z
  .string()
  .trim()
  .min(2)
  .max(160)
  .transform((name) => name.replace(/\s+/gu, " "));

const timezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(
    (timezone) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: timezone }).format();
        return true;
      } catch {
        return false;
      }
    },
    { message: "must be a recognized IANA time zone" },
  );

export const publicSchoolRegistrationSchema = z
  .object({
    school: z
      .object({
        name: schoolNameSchema,
        slug: schoolSlugSchema,
        timezone: timezoneSchema,
      })
      .strict(),
    administrator: z
      .object({
        email: userEmailSchema,
        password: passwordSchema,
      })
      .strict(),
  })
  .strict();

export const verifiedPublicRequestSchema = z
  .object({ csrfVerified: z.literal(true) })
  .strict();

export const resendSchoolVerificationSchema = z.strictObject({
  schoolSlug: schoolSlugSchema,
  email: userEmailSchema,
});

export type PublicSchoolRegistrationInput = z.infer<
  typeof publicSchoolRegistrationSchema
>;

export type VerifiedPublicRequest = z.infer<
  typeof verifiedPublicRequestSchema
>;
