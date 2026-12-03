"use server";

import type { Identity } from "../staff/staff-api";
import { actionConnection, PortalError, staffRecoveryCookie, type ActionConnection } from "./express";
import { authorized, credentials, failure, field, invalid, uuid } from "./action-support";
import type { Portal } from "./session";
import type { ActionResult } from "./portal-errors";

type Flow = { id: string; token: string; expiresAt: string };
type Setup = { secret: string; otpauthUri: string };
type Factors = { totp: boolean; recoveryCode: boolean };
type LoginReply = { status: "AUTHENTICATED"; session: Pick<Identity, "role"> } | {
  status: "PRE_AUTHENTICATION_REQUIRED"; next: "MFA" | "MFA_ENROLLMENT"; flow: Flow; availableFactors: Factors;
};
type MfaReply = { status: "AUTHENTICATED"; session: Pick<Identity, "role">; recoveryCodes?: string[] } |
  { status: "LOGIN_REQUIRED" | "ADDITIONAL_PASSKEY_REQUIRED"; recoveryCodes?: string[] };
type MfaFlow = Flow & { enrollment: boolean; factors: Factors };
type LoginView = { step: "authenticated" } | { step: "mfa"; setup?: Setup; factors: Factors; expiresAt: string };
type Proof = { flowId: string; flowToken: string; challengeId: string; challengeSecret: string };

function flowCookie(api: ActionConnection) {
  return { name: api.secure ? "__Host-silica.web-mfa" : "silica.web-mfa", path: "/", httpOnly: true, secure: api.secure, sameSite: "strict" as const };
}

function clearFlow(api: ActionConnection) {
  api.store.set({ ...flowCookie(api), value: "", maxAge: 0 });
}

function activeFlow(api: ActionConnection): MfaFlow {
  let flow: MfaFlow | undefined;
  try {
    flow = JSON.parse(api.store.get(flowCookie(api).name)?.value ?? "null") ?? undefined;
  } catch { /* Expire malformed state the same way as a missing flow. */ }
  if (!flow || typeof flow.expiresAt !== "string" || !Number.isFinite(Date.parse(flow.expiresAt)) ||
      Date.parse(flow.expiresAt) <= Date.now() || typeof flow.enrollment !== "boolean" ||
      typeof flow.factors?.totp !== "boolean" || typeof flow.factors.recoveryCode !== "boolean") {
    clearFlow(api);
    throw new PortalError(400, "MFA_FLOW_EXPIRED", "The sign-in attempt expired. Enter your email and password again.");
  }
  uuid(flow.id);
  if (typeof flow.token !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(flow.token)) {
    clearFlow(api);
    invalid("The sign-in attempt is invalid. Enter your email and password again.");
  }
  return flow;
}

function accepts(portal: Portal, session: Pick<Identity, "role">) {
  return portal === "parent" ? session.role === "GUARDIAN" : session.role === "TEACHER" || session.role === "SCHOOL_ADMIN";
}

async function completeSession(api: ActionConnection, portal: Portal, session: Pick<Identity, "role">) {
  if (!accepts(portal, session)) {
    // The new session stays in the request-local cookie jar. Revoke it without replacing browser cookies.
    await api.write("auth/logout", "POST", {}).catch(() => undefined);
    throw new PortalError(403, "FORBIDDEN", portal === "parent" ?
      "This sign-in is for parent accounts." : "This sign-in is for school staff.");
  }
  if (session.role === "SCHOOL_ADMIN") {
    await api.write("academic/classes/starter", "POST", {}).catch((error: unknown) => {
      if (error instanceof PortalError && error.status === 401) throw error;
      console.error("Starter class setup failed", error instanceof PortalError ? error.code : "UNKNOWN");
    });
  }
  api.commitCookies();
}

export async function staffLogin(fields: FormData): Promise<ActionResult<LoginView>> {
  try {
    const api = await actionConnection();
    clearFlow(api);
    api.store.set({ ...staffRecoveryCookie(api.secure), value: "", maxAge: 0 });
    const reply = await api.write<LoginReply>("auth/login", "POST", credentials(fields), "preauth");
    if (reply.status === "AUTHENTICATED") {
      await completeSession(api, "staff", reply.session);
    } else {
      const { flow, availableFactors: factors } = reply;
      const enrollment = reply.next === "MFA_ENROLLMENT";
      if (!enrollment && !factors.totp && !factors.recoveryCode) {
        invalid("This account needs its enrolled sign-in method. This staff preview supports authenticator apps.");
      }
      const setup = enrollment ? await api.write<Setup>("auth/mfa/totp/enrollment", "POST",
        { flow: { id: flow.id, token: flow.token } }, "preauth") : undefined;
      api.store.set({ ...flowCookie(api), value: JSON.stringify({ ...flow, enrollment, factors }),
        expires: new Date(flow.expiresAt) });
      return { ok: true, data: { step: "mfa", factors, expiresAt: flow.expiresAt, ...(setup ? { setup } : {}) } };
    }
  } catch (error) {
    return failure(error);
  }
  return { ok: true, data: { step: "authenticated" } };
}

export async function verifyStaffMfa(code: string, recovery: boolean): Promise<ActionResult<{ recoveryCodes?: string[]; signedIn: boolean }>> {
  try {
    const api = await actionConnection();
    const flow = activeFlow(api);
    if (typeof recovery !== "boolean" || (recovery && (flow.enrollment || !flow.factors.recoveryCode)) ||
        (!recovery && !flow.enrollment && !flow.factors.totp)) invalid("Choose an available sign-in method.");
    const path = flow.enrollment ? "totp/enrollment/confirm" : recovery ? "recovery-code/verify" : "totp/verify";
    const reply = await api.write<MfaReply>("auth/mfa/" + path, "POST", {
      flow: { id: flow.id, token: flow.token }, code: field(code, recovery ? 160 : 6, "Code").trim(),
    }, "preauth");
    clearFlow(api);
    if (reply.status === "AUTHENTICATED") {
      if (reply.recoveryCodes?.length) api.store.set({ ...staffRecoveryCookie(api.secure), value: "1", maxAge: 300 });
      await completeSession(api, "staff", reply.session);
    }
    if (reply.recoveryCodes?.length) {
      return { ok: true, data: { recoveryCodes: reply.recoveryCodes, signedIn: reply.status === "AUTHENTICATED" } };
    }
    if (reply.status !== "AUTHENTICATED") invalid("Sign in again to finish opening your workspace.");
  } catch (error) {
    return failure(error);
  }
  return { ok: true, data: { signedIn: true } };
}

export async function restartStaffLogin() {
  try {
    const api = await actionConnection();
    clearFlow(api);
    return { ok: true, data: undefined } as const;
  } catch (error) {
    return failure(error);
  }
}

export async function finishStaffRecovery() {
  return authorized("staff", "portal", async (api) => {
    api.store.set({ ...staffRecoveryCookie(api.secure), value: "", maxAge: 0 });
  });
}

export async function parentLogin(fields: FormData): Promise<ActionResult<void>> {
  try {
    const api = await actionConnection();
    const reply = await api.write<LoginReply>("auth/login", "POST", credentials(fields), "preauth");
    if (reply.status !== "AUTHENTICATED") invalid("This sign-in is for parent accounts.");
    await completeSession(api, "parent", reply.session);
  } catch (error) {
    return failure(error);
  }
  return { ok: true, data: undefined };
}

export async function requestPasswordReset(email: string): Promise<ActionResult<void>> {
  try {
    const api = await actionConnection();
    await api.write("auth/recovery/request", "POST", { email: field(email, 320, "Email").trim() }, "preauth");
    return { ok: true, data: undefined };
  } catch (error) {
    return failure(error);
  }
}

export async function setEmailProofPassword(mode: "activate" | "reset", proof: Proof, fields: FormData): Promise<ActionResult<void>> {
  try {
    const api = await actionConnection();
    if (mode !== "activate" && mode !== "reset") invalid("The email link is invalid.");
    const password = field(fields.get("password"), 128, "Password");
    if (password !== fields.get("confirm")) invalid("The passwords don’t match.");
    const flowToken = field(proof.flowToken, 128, "Flow token");
    const challengeSecret = field(proof.challengeSecret, 128, "Challenge");
    await api.write(mode === "activate" ? "auth/activate-account" : "auth/recovery/reset-password", "POST", {
      flowId: uuid(proof.flowId), challengeId: uuid(proof.challengeId), flowToken, challengeSecret, password,
    }, "preauth");
    api.commitCookies();
    return { ok: true, data: undefined };
  } catch (error) {
    return failure(error);
  }
}

export async function signOut(portal: Portal): Promise<ActionResult<void>> {
  if (portal !== "staff" && portal !== "parent") return failure(new PortalError(400, "VALIDATION_ERROR", "The portal is invalid."));
  return authorized(portal, "portal", async (api) => {
    await api.write("auth/logout", "POST", {});
    clearFlow(api);
    api.store.set({ ...staffRecoveryCookie(api.secure), value: "", maxAge: 0 });
  });
}
