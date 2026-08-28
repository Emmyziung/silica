import { z } from "zod";

export const platformAdminEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(320)
  .email();
