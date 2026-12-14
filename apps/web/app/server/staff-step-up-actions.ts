"use server";

import { authorized, field, invalid, uuid } from "./action-support";
import type { StaffPasskeyResponse } from "../staff/(workspace)/setup/staff-user-data";
import { PortalError, type ActionConnection } from "./express";

type Factors = { totp: boolean; passkey: boolean; recoveryCode: boolean };
type Flow = { id: string; token: string; expiresAt: string };
type PasskeyOptions = { challengeId: string; options: PublicKeyCredentialRequestOptionsJSON };

function proofCookie(api: ActionConnection) {
  return {
    name: api.secure ? "__Host-silica.web-step-up" : "silica.web-step-up", path: "/",
    httpOnly: true, secure: api.secure, sameSite: "strict" as const,
  };
}

function clear(api: ActionConnection) {
  api.store.set({ ...proofCookie(api), value: "", maxAge: 0 });
}

function currentProof(api: ActionConnection) {
  let flow: Flow | undefined;
  try { flow = JSON.parse(api.store.get(proofCookie(api).name)?.value ?? "null") ?? undefined; }
  catch { /* Malformed proofs are handled like expired ones. */ }
  if (!flow || !/^[A-Za-z0-9_-]{43}$/u.test(flow.token) || !(Date.parse(flow.expiresAt) > Date.now())) {
    clear(api);
    throw new PortalError(400, "STEP_UP_EXPIRED", "Verification expired. Enter your password again.");
  }
  return { id: uuid(flow.id), token: flow.token };
}

async function stepUpRequest<T>(api: ActionConnection, suffix: string, body: object) {
  try {
    return await api.write<T>("auth/step-up" + suffix, "POST", body);
  } catch (error) {
    if (error instanceof PortalError && ["INVALID_CREDENTIALS", "INVALID_MFA_PROOF"].includes(error.code)) {
      throw new PortalError(400, error.code, error.message, error.requestId, error.retryAfter);
    }
    throw error;
  }
}

export async function startStaffStepUp(password: string) {
  return authorized("staff", "admin", async (api) => {
    clear(api);
    const { flow, availableFactors } = await stepUpRequest<{ flow: Flow; availableFactors: Factors }>(api, "", {
      password: field(password, 256, "Password"),
    });
    api.store.set({ ...proofCookie(api), value: JSON.stringify(flow), expires: new Date(flow.expiresAt) });
    return availableFactors;
  });
}

export async function staffStepUpPasskeyOptions() {
  return authorized("staff", "admin", (api) =>
    stepUpRequest<PasskeyOptions>(api, "/passkey/options", { flow: currentProof(api) }));
}

export async function verifyStaffStepUp(proof:
  | { method: "totp" | "recovery-code"; code: string }
  | { method: "passkey"; challengeId: string; response: StaffPasskeyResponse },
) {
  return authorized("staff", "admin", async (api) => {
    const flow = currentProof(api);
    let result: { status: string };
    if (proof.method === "passkey") {
      result = await stepUpRequest(api, "/passkey/verify", { flow, challengeId: uuid(proof.challengeId), response: proof.response });
    } else {
      if (proof.method !== "totp" && proof.method !== "recovery-code") invalid("Choose an available verification method.");
      const code = field(proof.code, proof.method === "totp" ? 6 : 160, "Verification code").trim();
      result = await stepUpRequest(api, "/" + proof.method + "/verify", { flow, code });
    }
    clear(api);
    if (result.status !== "AUTHENTICATED") invalid("Sign in again to finish verification.");
  });
}
