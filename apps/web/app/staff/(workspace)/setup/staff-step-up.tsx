"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { staffStepUpPasskeyOptions, startStaffStepUp, verifyStaffStepUp } from "../../../server/staff-step-up-actions";
import { actionData } from "../../../server/portal-errors";
import { ErrorNotice } from "../../staff-ui";
import type { StaffPasskeyResponse } from "./staff-user-data";
import styles from "./staff-users.module.css";

type Method = "passkey" | "totp" | "recovery-code";
type MethodOption = { method: Method; name: string; available: boolean };

function fromBase64Url(value: string) {
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (character) => character.charCodeAt(0));
}

function toBase64Url(value: ArrayBuffer) {
  const binary = Array.from(new Uint8Array(value), (byte) => String.fromCharCode(byte)).join("");
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

function requestOptions(options: PublicKeyCredentialRequestOptionsJSON): PublicKeyCredentialRequestOptions {
  if (typeof PublicKeyCredential.parseRequestOptionsFromJSON === "function") {
    return PublicKeyCredential.parseRequestOptionsFromJSON(options);
  }
  const { challenge, allowCredentials, timeout, rpId, userVerification } = options;
  return {
    challenge: fromBase64Url(challenge),
    ...(allowCredentials ? { allowCredentials: allowCredentials.map(({ id }) => ({ id: fromBase64Url(id), type: "public-key" as const })) } : {}),
    ...(timeout !== undefined ? { timeout } : {}),
    ...(rpId ? { rpId } : {}),
    ...(userVerification === "required" || userVerification === "discouraged" || userVerification === "preferred" ? { userVerification } : {}),
  };
}

async function passkeyProof(signal: AbortSignal) {
  if (typeof PublicKeyCredential === "undefined" || !navigator.credentials) throw new Error("This browser does not support passkeys.");
  const { challengeId, options } = actionData(await staffStepUpPasskeyOptions());
  const credential = await navigator.credentials.get({ publicKey: requestOptions(options), signal });
  if (!(credential instanceof PublicKeyCredential) || !(credential.response instanceof AuthenticatorAssertionResponse)) {
    throw new Error("No passkey proof was returned.");
  }
  const response: StaffPasskeyResponse = {
    id: credential.id, rawId: toBase64Url(credential.rawId), type: "public-key",
    clientExtensionResults: credential.getClientExtensionResults(),
    response: {
      authenticatorData: toBase64Url(credential.response.authenticatorData),
      clientDataJSON: toBase64Url(credential.response.clientDataJSON),
      signature: toBase64Url(credential.response.signature),
      userHandle: credential.response.userHandle ? toBase64Url(credential.response.userHandle) : null,
    },
  };
  return { method: "passkey" as const, challengeId, response };
}

export function StaffStepUp({ onCancel, onVerified }: { onCancel: () => void; onVerified: () => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const authenticator = useRef<AbortController | null>(null);
  const [methods, setMethods] = useState<MethodOption[]>();
  const [method, setMethod] = useState<Method>("totp");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { authenticator.current?.abort(); node?.close(); };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError(undefined);
    try {
      if (!methods) {
        const factors = actionData(await startStaffStepUp(String(fields.get("password") ?? "")));
        const options: MethodOption[] = [
          { method: "totp", name: "Authenticator app", available: factors.totp },
          { method: "passkey", name: "Passkey", available: factors.passkey && typeof PublicKeyCredential !== "undefined" },
          { method: "recovery-code", name: "Recovery code", available: factors.recoveryCode },
        ];
        const available = options.filter((option) => option.available);
        if (!available[0]) throw new Error("No verification methods are available in this browser.");
        setMethods(available);
        setMethod(available[0].method);
      } else {
        const controller = new AbortController();
        authenticator.current = controller;
        const proof = method === "passkey" ? await passkeyProof(controller.signal) :
          { method, code: String(fields.get("code") ?? "").trim() };
        actionData(await verifyStaffStepUp(proof));
        await onVerified();
      }
    } catch (problem) {
      if (problem instanceof DOMException && problem.name === "NotAllowedError") {
        setError(new Error("The passkey prompt was closed or timed out. Try again or choose another method."));
      } else {
        setError(problem);
      }
      if (typeof problem === "object" && problem && "code" in problem && problem.code === "STEP_UP_EXPIRED") setMethods(undefined);
    } finally {
      authenticator.current = null;
      setBusy(false);
    }
  }

  return <dialog className={styles.dialog} ref={dialog} aria-labelledby="staff-step-up-title" onCancel={(event) => {
    event.preventDefault();
    if (!busy) onCancel();
  }}>
    <h3 id="staff-step-up-title">Verify it’s you</h3>
    <p>Enter your password and verify a second factor to continue the account change.</p>
    <ErrorNotice error={error} />
    <form method="post" className="staff-stack" key={methods ? "factor" : "password"} onSubmit={(event) => void submit(event)}>
      <fieldset className="staff-stack" disabled={busy}>
        {!methods ? <label>Password<input name="password" type="password" autoComplete="current-password" required autoFocus /></label> : <>
          <label>Verification method<select value={method} onChange={(event) => {
            setMethod(event.target.value as Method); setError(undefined);
          }}>
            {methods.map(({ method, name }) => <option key={method} value={method}>{name}</option>)}
          </select></label>
          {method === "totp" && <label>Authenticator code<input key="totp" name="code" inputMode="numeric"
            pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required /></label>}
          {method === "recovery-code" && <label>Recovery code<input key="recovery" name="code" maxLength={160}
            autoComplete="off" required /></label>}
        </>}
      </fieldset>
      <div className="staff-actions">
        <button className="staff-button" disabled={busy}>{busy ? "Verifying…" : !methods ? "Continue" : method === "passkey" ? "Use passkey" : "Verify code"}</button>
        {methods && <button type="button" className="staff-text-button" disabled={busy} onClick={() => { setMethods(undefined); setError(undefined); }}>Start over</button>}
        <button type="button" className="staff-button staff-button-secondary" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  </dialog>;
}
