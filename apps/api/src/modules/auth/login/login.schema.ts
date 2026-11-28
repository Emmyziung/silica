import { z } from "zod";

import { passwordProofSchema } from "../password/password.schema.js";

export const loginIdentifierSchema = z.string().trim().toLowerCase().min(1).max(320);

export const loginSchema = z
  .object({
    identifier: loginIdentifierSchema,
    password: passwordProofSchema,
  })
  .strict();

export type LoginInput = z.infer<typeof loginSchema>;
