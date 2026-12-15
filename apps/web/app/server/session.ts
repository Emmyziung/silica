import "server-only";

import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import type { Identity, School, Term } from "../staff/staff-api";
import { hasSessionCookie, portalRequest, PortalError, read } from "./express";

export type Portal = "staff" | "parent" | "student";
export const signInPath = (portal: Portal) => "/" + portal + "/sign-in";
export const isStaff = (identity: Identity) => identity.role === "SCHOOL_ADMIN" || identity.role === "TEACHER";

export function acceptsPortal(portal: Portal, identity: Pick<Identity, "role">) {
  return portal === "parent" ? identity.role === "GUARDIAN" : portal === "student" ?
    identity.role === "STUDENT" : identity.role === "TEACHER" || identity.role === "SCHOOL_ADMIN";
}

export const currentIdentity = cache(async () => {
  try {
    return await read<Identity>("auth/me");
  } catch (error) {
    if (error instanceof PortalError && error.status === 401) return null;
    throw error;
  }
});

export const requireIdentity = cache(async (portal: Portal) => {
  const identity = await currentIdentity();
  if (!identity) {
    if (hasSessionCookie(await portalRequest())) redirect("/session-expired?portal=" + portal);
    redirect(signInPath(portal));
  }
  if (acceptsPortal(portal, identity)) return identity;
  if (identity.role === "GUARDIAN") redirect("/parent");
  if (identity.role === "STUDENT") redirect("/student");
  if (isStaff(identity)) redirect("/staff");
  notFound();
});

export const staffContext = cache(async () => {
  const identity = await requireIdentity("staff");
  const [school, term] = await Promise.all([read<School>("tenant"), read<Term | null>("academic/terms/active")]);
  return { identity, school, term };
});

export async function pageData<T>(portal: Portal, load: () => Promise<T>) {
  try {
    return await load();
  } catch (error) {
    if (error instanceof PortalError && error.status === 401) redirect("/session-expired?portal=" + portal);
    if (error instanceof PortalError && error.status === 404) notFound();
    throw error;
  }
}

export function pageNumber(value: string | string[] | undefined) {
  if (typeof value !== "string" || !/^\d{1,7}$/u.test(value)) return 1;
  return Math.min(1_000_000, Math.max(1, Number(value)));
}
