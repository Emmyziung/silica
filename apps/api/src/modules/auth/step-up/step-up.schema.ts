import { z } from "zod";

export const stepUpRequestSchema = z
  .object({ password: z.string().min(1).max(128) })
  .strict();
