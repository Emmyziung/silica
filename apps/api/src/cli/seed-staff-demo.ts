import { randomBytes } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { z } from "zod";

import { env } from "../config/env.js";
import { disconnectDatabase } from "../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../infrastructure/database/tenant-transaction.js";
import { serializeOperationalError } from "../infrastructure/logging/operational-error.js";
import { hashPassword, verifyPassword } from "../modules/auth/password/password.service.js";
import { seedStaffDemo, staffDemos } from "./staff-demo-data.js";

const credentialsFile = new URL("../../.staff-demo-credentials.json", import.meta.url);
const password = z.string().min(15).max(128);
const savedAccounts = z.array(z.object({ email: z.string(), name: z.string().optional(), password }));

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
  let saved: z.infer<typeof savedAccounts> = [];
  try {
    saved = savedAccounts.parse(JSON.parse(await readFile(credentialsFile, "utf8")));
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
  const byEmail = new Map(saved.map((account) => [account.email, account]));
  if (byEmail.size !== saved.length) throw new Error("The demo credentials file has duplicate accounts.");
  for (const { accounts } of staffDemos) {
    for (const { email, name } of accounts) {
      if (!byEmail.has(email)) byEmail.set(email, { email, name, password: randomBytes(24).toString("base64url") });
    }
  }
  if (byEmail.size !== saved.length) {
    const temporary = new URL(`.staff-demo-credentials.json.${randomBytes(8).toString("hex")}.tmp`, credentialsFile);
    await writeFile(temporary, `${JSON.stringify([...byEmail.values()], null, 2)}\n`, { mode: 0o600, flag: "wx" });
    await rename(temporary, credentialsFile);
  }
  return byEmail;
}

async function main() {
  requireLocalDevelopment();
  const passwords = await demoPasswords();
  for (const demo of staffDemos) {
    const { schoolId, accounts } = demo;
    const candidate = (email: string) => password.parse(passwords.get(email)?.password);
    await seedStaffDemo(demo, await Promise.all([
      hashPassword(candidate(accounts[0].email)), hashPassword(candidate(accounts[1].email)), hashPassword(candidate(accounts[2].email)),
    ]));
    const listedAccounts = await withTenantTransaction(schoolId, (db) => db.user.findMany({
      where: { schoolId, normalizedEmail: { in: accounts.map(({ email }) => email) }, status: "ACTIVE" },
      select: { normalizedEmail: true, passwordHash: true },
    }));
    const matches = await Promise.all(accounts.map(({ email }) => {
      const stored = listedAccounts.find((account) => account.normalizedEmail === email)?.passwordHash;
      return stored ? verifyPassword(stored, candidate(email)) : false;
    }));
    if (matches.some((match) => !match)) {
      throw new Error(`A stored sign-in no longer matches an active account in ${demo.slug}. Existing accounts were preserved.`);
    }
    console.info(`Staff demo ready for ${demo.slug}. Open apps/api/.staff-demo-credentials.json for the local sign-ins.`);
  }
}

main().catch((error: unknown) => {
  console.error("Staff demo setup failed. Check the local development database, its migrations, and the demo credentials file.",
    serializeOperationalError(error));
  process.exitCode = 1;
}).finally(disconnectDatabase);
