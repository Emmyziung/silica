"use server";

import { failure, field, invalid, uuid } from "./action-support";
import { actionConnection, PortalError, type ActionConnection } from "./express";
import type { ActionResult } from "./portal-errors";

async function authorizedOperator<T>(operation: (api: ActionConnection) => Promise<T>): Promise<ActionResult<T>> {
  let api: ActionConnection | undefined;
  try {
    api = await actionConnection("platform");
    const identity = await api.get<{ role: string; schoolId: string | null }>("auth/me");
    if (identity.role !== "PLATFORM_ADMIN" || identity.schoolId !== null) throw new PortalError(403, "FORBIDDEN", "Operator access is required.");
    return { ok: true, data: await operation(api) };
  } catch (error) {
    return failure(error);
  } finally {
    api?.commitCookies();
  }
}

type SchoolAction = "approve" | "reject" | "reopen" | "close-request" | "suspend" | "reactivate";

export async function updateOperatorSchool(schoolId: string, action: SchoolAction, fields: FormData) {
  return authorizedOperator(async (api) => {
    const path = `schools/${uuid(schoolId)}`;
    switch (action) {
      case "approve": case "suspend": case "reactivate":
        await api.write(`${path}/${action}`, "POST", {});
        return;
      case "reject":
        await api.write(`${path}/reject`, "POST", { reason: field(fields.get("reason"), 1000, "Applicant-facing reason").trim() });
        return;
      case "reopen": case "close-request":
        await api.write(`${path}/reopening/${uuid(fields.get("requestId"))}`, "POST", { decision: action === "reopen" ? "REOPEN" : "CLOSE" });
        return;
      default: invalid("Choose an available school action.");
    }
  });
}

type Flow = { id: string; token: string; expiresAt: string };

const stepUpCookie = { name: "__Host-silica.operator-step-up", path: "/", httpOnly: true, secure: true, sameSite: "strict" as const };

export async function startOperatorStepUp(password: string) {
  return authorizedOperator(async (api) => {
    api.store.set({ ...stepUpCookie, value: "", maxAge: 0 });
    const { flow } = await api.write<{ flow: Flow }>("auth/step-up", "POST", { password: field(password, 128, "Password") });
    const proof = { id: flow.id, token: flow.token };
    const options = await api.write<{ challengeId: string; options: PublicKeyCredentialRequestOptionsJSON }>(
      "auth/step-up/passkey/options", "POST", { flow: proof });
    api.store.set({ ...stepUpCookie, value: JSON.stringify(flow), expires: new Date(flow.expiresAt) });
    return options;
  });
}

export async function finishOperatorStepUp(challengeId: string, response: object) {
  return authorizedOperator(async (api) => {
    let stored: Flow | undefined;
    try { stored = JSON.parse(api.store.get(stepUpCookie.name)?.value ?? "null") ?? undefined; }
    catch { /* An invalid cookie is treated as an expired verification. */ }
    if (!stored || !(Date.parse(stored.expiresAt) > Date.now())) invalid("Verification expired. Enter your password again.");
    const result = await api.write<{ status: string }>("auth/step-up/passkey/verify", "POST", {
      flow: { id: uuid(stored.id), token: field(stored.token, 43, "Verification token") }, challengeId: uuid(challengeId), response,
    });
    api.store.set({ ...stepUpCookie, value: "", maxAge: 0 });
    if (result.status !== "AUTHENTICATED") invalid("Sign in again to finish verification.");
  });
}

export async function recordOperatorCreditGrant(schoolId: string, termId: string, fields: FormData) {
  return authorizedOperator(async (api) => {
    const quantity = Number(field(fields.get("quantity"), 7, "Credit quantity"));
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1_000_000) invalid("Enter a whole credit quantity from 1 to 1,000,000.");
    await api.write(`schools/${uuid(schoolId)}/terms/${uuid(termId)}/credit-grants`, "POST", {
      quantity, paymentReference: field(fields.get("reference"), 128, "Grant reference").trim(),
    });
  });
}
