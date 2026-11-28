import { z } from "zod";

import { platformAdminEmailSchema } from "./platform-admin-bootstrap.schema.js";

export const recoveryIncidentReferenceSchema = z.string().trim().min(1).max(64)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u, "Use the incident reference only, with no spaces.");

export const platformAdminRecoverySchema = z.object({
  email: platformAdminEmailSchema,
  incidentReference: recoveryIncidentReferenceSchema,
  operator: z.string().min(1).max(128).regex(/^[^\s\p{C}]+$/u),
  password: z.unknown(),
}).strict();
