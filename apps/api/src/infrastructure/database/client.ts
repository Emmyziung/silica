import { PrismaPg } from "@prisma/adapter-pg";

import { env } from "../../config/env.js";
import { PrismaClient } from "../../generated/prisma/client.js";

function createDatabaseClient(connectionString: string): PrismaClient {
  const connection = new URL(connectionString);
  const existingOptions = connection.searchParams.get("options") ?? process.env.PGOPTIONS;

  // Prisma's PostgreSQL adapter interprets timestamps returned by PostgreSQL as UTC.
  connection.searchParams.set("options", [existingOptions, "-c timezone=UTC"].filter(Boolean).join(" "));
  const adapter = new PrismaPg({
    connectionString: connection.toString(),
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 300_000,
    max: env.DATABASE_POOL_MAX,
  });

  return new PrismaClient({
    adapter,
    errorFormat: env.NODE_ENV === "production" ? "minimal" : "pretty",
    log: [],
  });
}

/** Tenant-scoped client. Tenant repositories must use it through a tenant transaction. */
export const database = createDatabaseClient(env.DATABASE_URL);

/** Restricted client for public onboarding and explicitly authorized platform work. */
export const managementDatabase = createDatabaseClient(
  env.MANAGEMENT_DATABASE_URL,
);
