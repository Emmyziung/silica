import { z } from "zod";

import {
  MAXIMUM_PASSWORD_LENGTH,
  MINIMUM_PASSWORD_LENGTH,
} from "./password.constants.js";

export const passwordProofSchema = z.string().min(1).refine(
  (password) => Array.from(password).length <= MAXIMUM_PASSWORD_LENGTH,
  `Password must contain at most ${MAXIMUM_PASSWORD_LENGTH} characters.`,
);

export const passwordSchema = z.string().superRefine((password, context) => {
  const characterCount = Array.from(password).length;

  if (characterCount < MINIMUM_PASSWORD_LENGTH) {
    context.addIssue({
      code: "too_small",
      minimum: MINIMUM_PASSWORD_LENGTH,
      origin: "string",
      inclusive: true,
      message: `Password must contain at least ${MINIMUM_PASSWORD_LENGTH} characters.`,
    });
  }

  if (characterCount > MAXIMUM_PASSWORD_LENGTH) {
    context.addIssue({
      code: "too_big",
      maximum: MAXIMUM_PASSWORD_LENGTH,
      origin: "string",
      inclusive: true,
      message: `Password must contain at most ${MAXIMUM_PASSWORD_LENGTH} characters.`,
    });
  }
});

export function parsePassword(password: unknown): string {
  return passwordSchema.parse(password);
}
