import "server-only";

import { cache } from "react";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { portalRequest, PortalError, read } from "./express";

type Operator = { userId: string; schoolId: null; role: "PLATFORM_ADMIN" };

export async function requireOperatorAddress() {
  try {
    return await portalRequest("platform");
  } catch (error) {
    if (error instanceof PortalError && error.status === 404) notFound();
    throw error;
  }
}

export async function isOperatorAddress() {
  const request = await headers();
  return request.get("host")?.toLowerCase() === new URL(process.env.PLATFORM_APP_ORIGIN ?? "https://silica-ops.test:3443").host;
}

export const currentOperator = cache(async () => {
  await requireOperatorAddress();
  try {
    const identity = await read<Operator>("auth/me", "platform");
    return identity.role === "PLATFORM_ADMIN" && identity.schoolId === null ? identity : null;
  } catch (error) {
    if (error instanceof PortalError && error.status === 401) return null;
    throw error;
  }
});

export async function requireOperator() {
  const operator = await currentOperator();
  if (!operator) redirect("/platform/sign-in");
  return operator;
}
