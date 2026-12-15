"use server";

import { redirect } from "next/navigation";
import type { EmailProof } from "../lib/email-proof";
import { credentials, failure, field, invalid, uuid } from "./action-support";
import { actionConnection, type ActionConnection } from "./express";
import type { ActionResult } from "./portal-errors";

type Flow = { id: string; token: string };
type OperatorFlow = { flow: Flow; canRecover: boolean } | { bootstrapToken: string };
type LoginReply = { status: "PRE_AUTHENTICATION_REQUIRED"; next: "MFA"; flow: Flow & { expiresAt: string };
  availableFactors: { passkey: boolean; recoveryCode: boolean } };
type MfaReply = { status: "AUTHENTICATED"; session: { role: string; schoolId: string | null }; recoveryCodes?: string[] } |
  { status: "LOGIN_REQUIRED"; recoveryCodes?: string[] } | { status: "ADDITIONAL_PASSKEY_REQUIRED" };
type PasskeyOptions<T> = { challengeId: string; options: T };

function flowCookie(api: ActionConnection) {
  return { name: "__Host-silica.operator-mfa", path: "/", httpOnly: true, secure: api.secure, sameSite: "strict" as const };
}

function saveFlow(api: ActionConnection, flow: OperatorFlow, expires: Date) {
  api.store.set({ ...flowCookie(api), value: JSON.stringify(flow), expires });
}

function clearFlow(api: ActionConnection) {
  api.store.set({ ...flowCookie(api), value: "", maxAge: 0 });
}

function getFlow(api: ActionConnection) {
  let state: OperatorFlow | undefined;
  try {
    state = JSON.parse(api.store.get(flowCookie(api).name)?.value ?? "null") ?? undefined;
  } catch { /* Malformed state is treated as expired. */ }
  if (!state) invalid("This verification expired. Start again.");
  return state;
}

function loginFlow(api: ActionConnection) {
  const state = getFlow(api);
  if (!("flow" in state)) invalid("Sign in to continue.");
  return state;
}

function bootstrapFlow(api: ActionConnection) {
  const state = getFlow(api);
  if (!("bootstrapToken" in state)) invalid("Enter your enrollment token to continue.");
  return state;
}

function finish(api: ActionConnection, reply: MfaReply) {
  if (reply.status === "ADDITIONAL_PASSKEY_REQUIRED") return { status: reply.status } as const;
  if (reply.status === "AUTHENTICATED" && (reply.session.role !== "PLATFORM_ADMIN" || reply.session.schoolId !== null)) {
    invalid("This account cannot use the operator portal.");
  }
  clearFlow(api);
  api.commitCookies();
  return { status: reply.status, recoveryCodes: reply.recoveryCodes };
}

export async function startOperatorSignIn(form: FormData): Promise<ActionResult<{ canRecover: boolean }>> {
  try {
    const api = await actionConnection("platform");
    clearFlow(api);
    const login = await api.write<LoginReply>("auth/login", "POST", credentials(form), "preauth");
    if (login.status !== "PRE_AUTHENTICATION_REQUIRED" || login.next !== "MFA" || !login.availableFactors.passkey) {
      invalid("This account needs its operator passkeys before it can sign in.");
    }
    const canRecover = login.availableFactors.recoveryCode;
    saveFlow(api, { flow: { id: login.flow.id, token: login.flow.token }, canRecover }, new Date(login.flow.expiresAt));
    return { ok: true, data: { canRecover } };
  } catch (error) {
    return failure(error);
  }
}

export async function operatorSignInOptions() {
  try {
    const api = await actionConnection("platform");
    const { flow } = loginFlow(api);
    const data = await api.write<PasskeyOptions<PublicKeyCredentialRequestOptionsJSON>>(
      "auth/mfa/passkeys/authentication/options", "POST", { flow }, "preauth");
    return { ok: true, data } as const;
  } catch (error) {
    return failure<PasskeyOptions<PublicKeyCredentialRequestOptionsJSON>>(error);
  }
}

export async function finishOperatorSignIn(proof: { challengeId: string; response: object } | { code: string }) {
  try {
    const api = await actionConnection("platform");
    const { flow, canRecover } = loginFlow(api);
    const recovery = "code" in proof;
    if (recovery && !canRecover) invalid("Choose an available sign-in method.");
    const reply = await api.write<MfaReply>(
      recovery ? "auth/mfa/recovery-code/verify" : "auth/mfa/passkeys/authentication/verify", "POST",
      recovery ? { flow, code: field(proof.code, 160, "Recovery code").trim() } :
        { flow, challengeId: uuid(proof.challengeId), response: proof.response }, "preauth");
    return { ok: true, data: finish(api, reply) } as const;
  } catch (error) {
    return failure<ReturnType<typeof finish>>(error);
  }
}

export async function operatorEnrollmentOptions(name: string, token?: string) {
  try {
    const api = await actionConnection("platform");
    const flow = token === undefined ? bootstrapFlow(api) : { bootstrapToken: field(token, 162, "Enrollment token").trim() };
    const data = await api.write<PasskeyOptions<PublicKeyCredentialCreationOptionsJSON>>(
      "auth/mfa/passkeys/registration/options", "POST", { flow, name: field(name, 80, "Passkey name").trim() }, "preauth");
    if (token !== undefined) saveFlow(api, flow, new Date(Date.now() + 15 * 60 * 1000));
    return { ok: true, data } as const;
  } catch (error) {
    return failure<PasskeyOptions<PublicKeyCredentialCreationOptionsJSON>>(error);
  }
}

export async function finishOperatorEnrollment(name: string, challengeId: string, response: object) {
  try {
    const api = await actionConnection("platform");
    const reply = await api.write<MfaReply>("auth/mfa/passkeys/registration/verify", "POST", {
      flow: bootstrapFlow(api), name: field(name, 80, "Passkey name").trim(), challengeId: uuid(challengeId), response,
    }, "preauth");
    return { ok: true, data: finish(api, reply) } as const;
  } catch (error) {
    return failure<ReturnType<typeof finish>>(error);
  }
}

export async function operatorSignOut() {
  const api = await actionConnection("platform");
  await api.write("auth/logout", "POST", {});
  clearFlow(api);
  api.commitCookies();
  redirect("/platform/sign-in");
}

function recoveryProof(proof: EmailProof) {
  return { flowId: uuid(proof.flowId), challengeId: uuid(proof.challengeId),
    flowToken: field(proof.flowToken, 43, "Recovery token"), challengeSecret: field(proof.challengeSecret, 43, "Recovery proof") };
}

export async function requestOperatorPasswordReset(email: string): Promise<ActionResult<void>> {
  try {
    const api = await actionConnection("platform");
    await api.write("auth/recovery/request", "POST", { email: field(email, 320, "Email").trim() }, "preauth");
    api.commitCookies();
    return { ok: true, data: undefined };
  } catch (error) {
    return failure(error);
  }
}

export async function administratorRecoveryOptions(proof: EmailProof, scope: "school" | "platform") {
  try {
    if (scope !== "school" && scope !== "platform") invalid("This recovery link is invalid.");
    const api = await actionConnection(scope);
    const data = await api.write<PasskeyOptions<PublicKeyCredentialRequestOptionsJSON>>(
      "auth/recovery/administrator/passkey/options", "POST", recoveryProof(proof), "preauth");
    return { ok: true, data } as const;
  } catch (error) {
    return failure<PasskeyOptions<PublicKeyCredentialRequestOptionsJSON>>(error);
  }
}

export async function finishAdministratorPasswordReset(proof: EmailProof, fields: FormData,
  factor: { challengeId: string; response: object } | { code: string; method: "RECOVERY_CODE" | "TOTP" },
  scope: "school" | "platform"): Promise<ActionResult<void>> {
  try {
    if (scope !== "school" && scope !== "platform") invalid("This recovery link is invalid.");
    const api = await actionConnection(scope);
    const password = field(fields.get("password"), 128, "Password");
    if (password !== fields.get("confirm")) invalid("The passwords don’t match.");
    await api.write("auth/recovery/administrator/reset-password", "POST", { ...recoveryProof(proof), password,
      factor: "code" in factor ? { method: factor.method, code: field(factor.code, 160, "Recovery code").trim() } :
        { method: "PASSKEY", challengeId: uuid(factor.challengeId), response: factor.response },
    }, "preauth");
    if (scope === "platform") clearFlow(api);
    api.commitCookies();
    return { ok: true, data: undefined };
  } catch (error) {
    return failure(error);
  }
}
