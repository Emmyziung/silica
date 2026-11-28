import { env } from "../../config/env.js";
import { database, managementDatabase } from "./client.js";
import { verifyRuntimeDatabaseAccess } from "./runtime-access.js";

export async function connectDatabase(): Promise<void> {
  if (env.NODE_ENV === "production") {
    try {
      await verifyRuntimeDatabaseAccess(database, managementDatabase);
    } catch (error: unknown) {
      await Promise.allSettled([database.$disconnect(), managementDatabase.$disconnect()]);
      throw error;
    }
    return;
  }
  await Promise.all([database.$connect(), managementDatabase.$connect()]);
}

export async function disconnectDatabase(): Promise<void> {
  await Promise.all([database.$disconnect(), managementDatabase.$disconnect()]);
}
