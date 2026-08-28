import { database, managementDatabase } from "./client.js";

export async function connectDatabase(): Promise<void> {
  await Promise.all([database.$connect(), managementDatabase.$connect()]);
}

export async function disconnectDatabase(): Promise<void> {
  await Promise.all([database.$disconnect(), managementDatabase.$disconnect()]);
}
