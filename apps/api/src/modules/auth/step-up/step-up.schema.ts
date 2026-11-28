import { z } from "zod";

import { passwordProofSchema } from "../password/password.schema.js";

export const stepUpRequestSchema = z
  .object({ password: passwordProofSchema })
  .strict();
