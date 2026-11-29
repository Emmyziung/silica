import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";

import { env } from "../config/env.js";
import { disconnectDatabase } from "../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../infrastructure/database/tenant-transaction.js";
import { serializeOperationalError } from "../infrastructure/logging/operational-error.js";
import { hashPassword, verifyPassword } from "../modules/auth/password/password.service.js";
import { seedStaffDemo, staffDemoAccounts, staffDemoSlug } from "./staff-demo-data.js";

const credentialsFile = new URL("../../.staff-demo-credentials.json", import.meta.url);
const password = z.string().min(15).max(128);
const passwordSchema = z.tuple([password, password, password]);

function requireLocalDevelopment(): void {
  if (env.NODE_ENV !== "development") throw new Error("This command requires NODE_ENV=development.");
  for (const connection of [env.DATABASE_URL, env.MANAGEMENT_DATABASE_URL]) {
    const url = new URL(connection);
    if (url.pathname !== "/silica_dev" || !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname) ||
        [...url.searchParams.keys()].some((key) => ["host", "hostaddr", "port", "database", "dbname", "socket"].includes(key.toLowerCase()))) {
      throw new Error("This command requires local silica_dev runtime connections.");
    }
  }
}

async function demoPasswords() {
  try {
    const saved = z.array(z.object({ email: z.string(), password: z.string() })).parse(
      JSON.parse(await readFile(credentialsFile, "utf8")),
    );
    return passwordSchema.parse(staffDemoAccounts.map(({ email }) => saved.find((account) => account.email === email)?.password));
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    const accounts = staffDemoAccounts.map(({ email, name }) => ({ email, name, password: randomBytes(24).toString("base64url") }));
    await writeFile(credentialsFile, `${JSON.stringify(accounts, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    return passwordSchema.parse(accounts.map(({ password }) => password));
  }
}

async function main() {
  requireLocalDevelopment();
  const passwords = await demoPasswords();
  const [admin, subjectTeacher, classTeacher] = passwords;
  const schoolId = await seedStaffDemo(await Promise.all([hashPassword(admin), hashPassword(subjectTeacher), hashPassword(classTeacher)]));
  const listedAccounts = await withTenantTransaction(schoolId, (db) => db.user.findMany({
    where: { schoolId, normalizedEmail: { in: staffDemoAccounts.map(({ email }) => email) } },
    select: { normalizedEmail: true, passwordHash: true },
  }));
  const matches = await Promise.all(staffDemoAccounts.map(({ email }, index) => {
    const stored = listedAccounts.find((account) => account.normalizedEmail === email)?.passwordHash;
    const candidate = passwords[index];
    return stored && candidate ? verifyPassword(stored, candidate) : false;
  }));
  if (matches.some((match) => !match)) console.warn("One or more demo passwords were changed after setup. Existing passwords were preserved.");
  console.info(`Staff demo ready for ${staffDemoSlug}. Open apps/api/.staff-demo-credentials.json for the local sign-ins.`);
}

main().catch((error: unknown) => {
  console.error("Staff demo setup failed. Check the local development database, its migrations, and the demo credentials file.",
    serializeOperationalError(error));
  process.exitCode = 1;
}).finally(disconnectDatabase);
