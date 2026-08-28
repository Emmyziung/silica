import { config as loadDotenv } from "dotenv";
import { defineConfig } from "prisma/config";

loadDotenv({
  path: new URL(".env.migration", import.meta.url),
  quiet: true,
});

const databaseTarget = process.env.PRISMA_DATABASE_TARGET ?? "development";

if (!(["development", "test"] as const).includes(databaseTarget as "development" | "test")) {
  throw new Error("PRISMA_DATABASE_TARGET must be either development or test.");
}

function requiredEnvironmentVariable(name: string): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(`${name} is required by Prisma.`);
  }

  return value;
}

const isTestDatabase = databaseTarget === "test";
const datasourceUrl = requiredEnvironmentVariable(
  isTestDatabase ? "TEST_DATABASE_MIGRATION_URL" : "DATABASE_MIGRATION_URL",
);

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: datasourceUrl,
    ...(isTestDatabase
      ? {}
      : {
          shadowDatabaseUrl: requiredEnvironmentVariable(
            "SHADOW_DATABASE_URL",
          ),
        }),
  },
});
