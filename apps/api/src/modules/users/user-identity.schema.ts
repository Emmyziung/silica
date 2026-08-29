import { z } from "zod";

export const userEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(320)
  .email();

export const studentUsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9._-]{2,63}$/u);
