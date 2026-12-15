import "server-only";

import type { Identity } from "../staff/staff-api";
import { actionConnection, PortalError, type ActionConnection } from "./express";
import type { ActionResult } from "./portal-errors";
import { isStaff, type Portal } from "./session";

export function failure<T>(error: unknown): ActionResult<T> {
  return { ok: false, error: error instanceof PortalError ? error.toResponse() :
    { status: 500, code: "STAFF_REQUEST_FAILED", message: "The action could not be completed." } };
}

export function invalid(message: string): never {
  throw new PortalError(400, "VALIDATION_ERROR", message);
}

export function uuid(value: unknown) {
  if (typeof value !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value)) invalid("The selected record is invalid.");
  return value;
}

export function field(value: unknown, maximum: number, label: string, allowEmpty = false) {
  if (typeof value !== "string" || value.length > maximum || (!allowEmpty && !value.trim())) invalid(label + " is invalid.");
  return value;
}

export function credentials(fields: FormData) {
  return { identifier: field(fields.get("email"), 320, "Email").trim(), password: field(fields.get("password"), 128, "Password") };
}

export async function authorized<T>(portal: Portal, access: "admin" | "portal", operation: (api: ActionConnection) => Promise<T>): Promise<ActionResult<T>> {
  let api: ActionConnection | undefined;
  try {
    api = await actionConnection();
    const identity = await api.get<Identity>("auth/me");
    const allowed = access === "admin" ? identity.role === "SCHOOL_ADMIN" : portal === "staff" ? isStaff(identity) : identity.role === "GUARDIAN";
    if (!allowed) throw new PortalError(403, "FORBIDDEN", "You do not have permission to complete this action.");
    return { ok: true, data: await operation(api) };
  } catch (error) {
    if (error instanceof PortalError && error.status === 401) {
      return { ok: false, error: { ...error.toResponse(), signIn: portal } };
    }
    return failure(error);
  } finally {
    api?.commitCookies();
  }
}

export async function authorizedOperator<T>(operation: (api: ActionConnection) => Promise<T>): Promise<ActionResult<T>> {
  let api: ActionConnection | undefined;
  try {
    api = await actionConnection("platform");
    const identity = await api.get<Identity>("auth/me");
    if (identity.role !== "PLATFORM_ADMIN" || identity.schoolId !== null) throw new PortalError(403, "FORBIDDEN", "Operator access is required.");
    return { ok: true, data: await operation(api) };
  } catch (error) {
    return failure(error);
  } finally {
    api?.commitCookies();
  }
}
