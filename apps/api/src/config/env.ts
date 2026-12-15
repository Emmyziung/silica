import { isIP } from "node:net";

import { config as loadDotenv } from "dotenv";
import { z } from "zod";

import { hmacKeyConfigurationSchema } from "../shared/crypto/versioned-hmac.js";
import {
  parseVersionedKeyConfiguration,
  versionedKeyConfigurationSchema,
} from "../shared/crypto/versioned-key.js";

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

function verifiesDatabaseCertificate(connectionString: string) {
  if (!URL.canParse(connectionString)) return false;
  const url = new URL(connectionString);
  const modes = url.searchParams.getAll("sslmode");
  return modes.length === 1 && modes[0] === "verify-full";
}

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

const trustedOriginSchema = z
  .string()
  .trim()
  .url()
  .transform((value, context) => {
    const url = new URL(value);

    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      (url.pathname !== "/" && url.pathname !== "") ||
      url.search ||
      url.hash
    ) {
      context.addIssue({
        code: "custom",
        message: "must be an HTTP(S) origin without credentials, path, query, or fragment",
      });

      return z.NEVER;
    }

    return url.origin;
  });

const tenantOriginTemplateSchema = z
  .string()
  .trim()
  .max(300)
  .refine(
    (value) => value.split("{schoolSlug}").length === 2,
    { message: "must contain exactly one {schoolSlug} placeholder" },
  )
  .transform((value, context) => {
    const candidate = value.replace("{schoolSlug}", "example-school");
    const parsed = trustedOriginSchema.safeParse(candidate);

    if (!parsed.success) {
      context.addIssue({
        code: "custom",
        message: "must produce a valid trusted origin",
      });

      return z.NEVER;
    }

    return value.replace(/\/$/u, "");
  });

const relyingPartyIdSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .refine(
    (value) =>
      value === "localhost" ||
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(
        value,
      ),
    { message: "must be localhost or a valid domain name" },
  );

function hostMatchesRelyingPartyId(host: string, rpId: string): boolean {
  return host === rpId || host.endsWith(`.${rpId}`);
}

function keyConfigurationsOverlap(
  first: string,
  second: string,
): boolean {
  const secondKeys = new Set(
    parseVersionedKeyConfiguration(second).map(({ key }) => key.toString("hex")),
  );

  return parseVersionedKeyConfiguration(first).some(({ key }) =>
    secondKeys.has(key.toString("hex")),
  );
}

const ipAllowlistSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .transform((value, context) => {
    const addresses = value
      .split(",")
      .map((address) => address.trim())
      .filter(Boolean);
    const uniqueAddresses = [...new Set(addresses)];

    if (
      uniqueAddresses.length === 0 ||
      uniqueAddresses.length > 32 ||
      uniqueAddresses.some((address) => isIP(address) === 0)
    ) {
      context.addIssue({
        code: "custom",
        message: "must be a comma-separated list of valid IP addresses",
      });

      return z.NEVER;
    }

    return Object.freeze(uniqueAddresses);
  });

const trustedProxyIpsSchema = ipAllowlistSchema.refine(
  (addresses) => addresses.every((address) => !address.includes("%")),
  { message: "must use exact proxy IP addresses without interface identifiers" },
);

const environmentSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    NODE_TLS_REJECT_UNAUTHORIZED: z.string().optional(),
    HOST: z.string().trim().min(1).default("0.0.0.0"),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3_000),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    AUTH_CODE_HMAC_KEYS: hmacKeyConfigurationSchema,
    RATE_LIMIT_HMAC_KEYS: hmacKeyConfigurationSchema.optional(),
    CSRF_HMAC_KEYS: hmacKeyConfigurationSchema.optional(),
    EMAIL_OUTBOX_ENCRYPTION_KEYS: versionedKeyConfigurationSchema,
    MFA_TOTP_ENCRYPTION_KEYS: versionedKeyConfigurationSchema.optional(),
    MFA_RECOVERY_CODE_HMAC_KEYS: hmacKeyConfigurationSchema.optional(),
    WEBAUTHN_RP_ID: relyingPartyIdSchema.optional(),
    PLATFORM_WEBAUTHN_RP_ID: relyingPartyIdSchema.optional(),
    WEBAUTHN_RP_NAME: z.string().trim().min(1).max(64).default("Silica School"),
    PUBLIC_APP_ORIGIN: trustedOriginSchema.default("http://127.0.0.1:3001"),
    PLATFORM_APP_ORIGIN: trustedOriginSchema,
    TENANT_APP_ORIGIN_TEMPLATE: tenantOriginTemplateSchema,
    DATABASE_URL: postgresConnectionUrlSchema,
    MANAGEMENT_DATABASE_URL: postgresConnectionUrlSchema,
    TENANT_BASE_DOMAIN: tenantBaseDomainSchema.optional(),
    TRUSTED_PROXY_IPS: trustedProxyIpsSchema.optional(),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
    PAYSTACK_SECRET_KEY: z.string().regex(/^sk_(test|live)_[a-zA-Z0-9]+$/u).optional(),
    PAYSTACK_WEBHOOK_SECRETS: z.string().regex(/^whsec_[\w-]+(?:,whsec_[\w-]+)*$/u).optional(),
    PAYSTACK_CHECKOUT_PAUSED: z.enum(["true", "false"]).default("false"),
    PAYSTACK_STARTER_ACCOUNT: z.enum(["true", "false"]).default("true"),
    BILLING_SELLER_NAME: z.string().trim().min(1).max(160).optional(),
    BILLING_SELLER_ADDRESS: z.string().trim().min(1).max(300).optional(),
    BILLING_SELLER_TAX_ID: z.string().trim().min(1).max(64).optional(),
    BILLING_TAX_RATE_BPS: z.string().regex(/^\d{1,5}$/u).transform(Number).pipe(z.number().int().max(10_000)).optional(),
    POSTMARK_SERVER_TOKEN: z.string().trim().min(20).max(200).optional(),
    POSTMARK_FROM_EMAIL: z.string().trim().toLowerCase().email().optional(),
    POSTMARK_MESSAGE_STREAM: z.string().trim().min(1).max(100).default("outbound"),
    POSTMARK_WEBHOOK_USERNAME: z
      .string()
      .trim()
      .min(8)
      .max(100)
      .refine((value) => !value.includes(":"), {
        message: "must not contain a colon",
      })
      .optional(),
    POSTMARK_WEBHOOK_PASSWORD: z.string().min(20).max(200).optional(),
    POSTMARK_WEBHOOK_ALLOWED_IPS: ipAllowlistSchema.optional(),
    EMAIL_GLOBAL_SEND_LIMIT_PER_HOUR: z.coerce
      .number()
      .int()
      .min(1)
      .max(10_000)
      .default(100),
  })
  .superRefine((environment, context) => {
    if (environment.PAYSTACK_SECRET_KEY && environment.NODE_ENV !== "test") {
      const live = environment.PAYSTACK_SECRET_KEY.startsWith("sk_live_");
      if (live !== (environment.NODE_ENV === "production")) {
        context.addIssue({ code: "custom", path: ["PAYSTACK_SECRET_KEY"], message: "must match the deployment's payment environment" });
      }
      if (live) {
        for (const key of ["BILLING_SELLER_NAME", "BILLING_SELLER_ADDRESS", "BILLING_TAX_RATE_BPS"] as const) {
          if (environment[key] === undefined) context.addIssue({ code: "custom", path: [key], message: "is required for live billing" });
        }
        if (environment.BILLING_TAX_RATE_BPS && !environment.BILLING_SELLER_TAX_ID) {
          context.addIssue({ code: "custom", path: ["BILLING_SELLER_TAX_ID"], message: "is required with live tax collection" });
        }
      }
    }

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

    if (environment.NODE_ENV === "production") {
      for (const name of ["DATABASE_URL", "MANAGEMENT_DATABASE_URL"] as const) {
        if (!verifiesDatabaseCertificate(environment[name])) {
          context.addIssue({ code: "custom", path: [name], message: "must require certificate and hostname verification (sslmode=verify-full)" });
        }
      }
      if (environment.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
        context.addIssue({ code: "custom", path: ["NODE_TLS_REJECT_UNAUTHORIZED"], message: "must allow TLS certificate verification" });
      }
      if (!environment.TRUSTED_PROXY_IPS) {
        context.addIssue({
          code: "custom",
          path: ["TRUSTED_PROXY_IPS"],
          message: "is required for the production TLS proxy",
        });
      }
      if (!environment.CSRF_HMAC_KEYS) {
        context.addIssue({
          code: "custom",
          path: ["CSRF_HMAC_KEYS"],
          message: "is required in production",
        });
      } else if (
        keyConfigurationsOverlap(
          environment.CSRF_HMAC_KEYS,
          environment.AUTH_CODE_HMAC_KEYS,
        )
      ) {
        context.addIssue({
          code: "custom",
          path: ["CSRF_HMAC_KEYS"],
          message: "must use keys dedicated to CSRF signing",
        });
      }

      if (!environment.MFA_TOTP_ENCRYPTION_KEYS) {
        context.addIssue({
          code: "custom",
          path: ["MFA_TOTP_ENCRYPTION_KEYS"],
          message: "is required in production",
        });
      }

      if (!environment.MFA_RECOVERY_CODE_HMAC_KEYS) {
        context.addIssue({
          code: "custom",
          path: ["MFA_RECOVERY_CODE_HMAC_KEYS"],
          message: "is required in production",
        });
      }

      const configuredSecurityKeys = [
        environment.AUTH_CODE_HMAC_KEYS,
        environment.CSRF_HMAC_KEYS,
        environment.EMAIL_OUTBOX_ENCRYPTION_KEYS,
        environment.MFA_TOTP_ENCRYPTION_KEYS,
        environment.MFA_RECOVERY_CODE_HMAC_KEYS,
      ].filter((value): value is string => value !== undefined);

      const rateLimitKeyConfiguration = environment.RATE_LIMIT_HMAC_KEYS;
      if (!rateLimitKeyConfiguration || configuredSecurityKeys.some((configuration) =>
        keyConfigurationsOverlap(rateLimitKeyConfiguration, configuration),
      )) {
        context.addIssue({
          code: "custom",
          path: ["RATE_LIMIT_HMAC_KEYS"],
          message: "must use a dedicated HMAC key in production",
        });
      }

      if (
        configuredSecurityKeys.some((configuration, index) =>
          configuredSecurityKeys
            .slice(index + 1)
            .some((other) => keyConfigurationsOverlap(configuration, other)),
        )
      ) {
        context.addIssue({
          code: "custom",
          path: ["MFA_TOTP_ENCRYPTION_KEYS"],
          message: "all authentication encryption and HMAC keys must be distinct",
        });
      }

      const platformHost = new URL(environment.PLATFORM_APP_ORIGIN).hostname;
      const publicHost = new URL(environment.PUBLIC_APP_ORIGIN).hostname;
      const tenantHost = new URL(environment.TENANT_APP_ORIGIN_TEMPLATE.replace("{schoolSlug}", "example-school")).hostname;
      if (!environment.WEBAUTHN_RP_ID || !hostMatchesRelyingPartyId(tenantHost, environment.WEBAUTHN_RP_ID)) {
        context.addIssue({
          code: "custom",
          path: ["WEBAUTHN_RP_ID"],
          message: "must be a registrable suffix of the school application origin",
        });
      }
      if (environment.PLATFORM_WEBAUTHN_RP_ID !== platformHost ||
        hostMatchesRelyingPartyId(publicHost, platformHost) || hostMatchesRelyingPartyId(platformHost, publicHost) ||
        hostMatchesRelyingPartyId(tenantHost, platformHost) ||
        (environment.WEBAUTHN_RP_ID && hostMatchesRelyingPartyId(platformHost, environment.WEBAUTHN_RP_ID))) {
        context.addIssue({ code: "custom", path: ["PLATFORM_WEBAUTHN_RP_ID"],
          message: "must equal the platform hostname and be outside the public and school credential scopes" });
      }

      for (const [name, value] of [
        ["POSTMARK_SERVER_TOKEN", environment.POSTMARK_SERVER_TOKEN],
        ["POSTMARK_FROM_EMAIL", environment.POSTMARK_FROM_EMAIL],
        ["POSTMARK_WEBHOOK_USERNAME", environment.POSTMARK_WEBHOOK_USERNAME],
        ["POSTMARK_WEBHOOK_PASSWORD", environment.POSTMARK_WEBHOOK_PASSWORD],
        [
          "POSTMARK_WEBHOOK_ALLOWED_IPS",
          environment.POSTMARK_WEBHOOK_ALLOWED_IPS,
        ],
      ] as const) {
        if (!value) {
          context.addIssue({
            code: "custom",
            path: [name],
            message: "is required in production",
          });
        }
      }

      if (!environment.PLATFORM_APP_ORIGIN.startsWith("https://")) {
        context.addIssue({
          code: "custom",
          path: ["PLATFORM_APP_ORIGIN"],
          message: "must use HTTPS in production",
        });
      }

      if (!environment.PUBLIC_APP_ORIGIN.startsWith("https://")) {
        context.addIssue({ code: "custom", path: ["PUBLIC_APP_ORIGIN"], message: "must use HTTPS in production" });
      }

      const tenantOrigin = environment.TENANT_APP_ORIGIN_TEMPLATE.replace(
        "{schoolSlug}",
        "example-school",
      );

      if (!tenantOrigin.startsWith("https://")) {
        context.addIssue({
          code: "custom",
          path: ["TENANT_APP_ORIGIN_TEMPLATE"],
          message: "must use HTTPS in production",
        });
      }
      if (environment.TENANT_BASE_DOMAIN &&
        new URL(tenantOrigin).hostname !== `example-school.${environment.TENANT_BASE_DOMAIN}`) {
        context.addIssue({
          code: "custom",
          path: ["TENANT_APP_ORIGIN_TEMPLATE"],
          message: "must match the tenant routing domain with {schoolSlug} as the first label",
        });
      }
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
