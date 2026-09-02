import { z } from "zod";

export const loginSchema = z
  .object({
    identifier: z.string().trim().toLowerCase().min(1).max(320),
    password: z.string().min(1).max(128),
  })
  .strict();

export type LoginInput = z.infer<typeof loginSchema>;
