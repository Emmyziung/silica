import { z } from "zod";

import { passwordProofSchema } from "../password/password.schema.js";

export const loginSchema = z
  .object({
    identifier: z.string().trim().toLowerCase().min(1).max(320),
    password: passwordProofSchema,
  })
  .strict();

export type LoginInput = z.infer<typeof loginSchema>;
