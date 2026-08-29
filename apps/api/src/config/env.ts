import { config as loadDotenv } from "dotenv";
import { z } from "zod";

import { hmacKeyConfigurationSchema } from "../shared/crypto/versioned-hmac.js";

loadDotenv({
  path: new URL("../../.env", import.meta.url),
  quiet: true,
});

const postgresConnectionUrlSchema = z
  .string()
  .trim()
  .url()
  .refine(
    (value) => {
      const url = new URL(value);

      return (
        ["postgres:", "postgresql:"].includes(url.protocol) &&
        url.username.length > 0 &&
        url.password.length > 0 &&
        url.hostname.length > 0 &&
        url.pathname.length > 1
      );
    },
    {
      message:
        "must be a PostgreSQL URL containing a username, password, host, and database name",
    },
  );

const tenantBaseDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .refine(
    (value) =>
      !value.includes("://") &&
      !value.includes(":") &&
      !value.includes("/") &&
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(
        value,
      ),
    { message: "must be a DNS hostname without a scheme, port, or path" },
  );

const environmentSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    HOST: z.string().trim().min(1).default("0.0.0.0"),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3_000),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    AUTH_CODE_HMAC_KEYS: hmacKeyConfigurationSchema,
    DATABASE_URL: postgresConnectionUrlSchema,
    MANAGEMENT_DATABASE_URL: postgresConnectionUrlSchema,
    TENANT_BASE_DOMAIN: tenantBaseDomainSchema.optional(),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  })
  .superRefine((environment, context) => {
    if (
      environment.NODE_ENV === "production" &&
      !environment.TENANT_BASE_DOMAIN
    ) {
      context.addIssue({
        code: "custom",
        path: ["TENANT_BASE_DOMAIN"],
        message: "is required in production",
      });
    }
  })
  .readonly();

export type Environment = z.infer<typeof environmentSchema>;

export function parseEnvironment(input: NodeJS.ProcessEnv): Environment {
  const result = environmentSchema.safeParse(input);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");

    throw new Error(`Invalid environment configuration: ${details}`);
  }

  return Object.freeze(result.data);
}

export const env = parseEnvironment(process.env);
