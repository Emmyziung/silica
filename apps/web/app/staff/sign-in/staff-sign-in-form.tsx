"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { finishStaffRecovery, restartStaffLogin, staffLogin, verifyStaffMfa } from "../../server/auth-actions";
import { ErrorNotice, Notice, StaffBrand } from "../staff-ui";
import { AuthenticatorSetup } from "./authenticator-setup";

type MfaStep = { expiresAt: string; factors: { totp: boolean; recoveryCode: boolean }; setup?: { secret: string; otpauthUri: string } };

export function StaffSignInForm({ localSchool, pendingRecovery }: { localSchool: string; pendingRecovery: boolean }) {
  const router = useRouter();
  const [mfa, setMfa] = useState<MfaStep>();
  const [recovery, setRecovery] = useState<{ signedIn: boolean; recoveryCodes: string[] }>();
  const [usingRecoveryCode, setUsingRecoveryCode] = useState(false);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);

  async function continueAfterRecovery() {
    if (!recovery?.signedIn && !pendingRecovery) {
      setRecovery(undefined);
      return;
    }
    setBusy(true);
    try {
      const result = await finishStaffRecovery();
      if (!result.ok) setError(result.error);
      else router.replace("/staff");
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  async function restart() {
    setBusy(true);
    try {
      const result = await restartStaffLogin();
      if (!result.ok) { setError(result.error); return; }
      setMfa(undefined);
      setUsingRecoveryCode(false);
      setError(undefined);
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError(undefined);
    try {
      if (mfa) {
        const result = await verifyStaffMfa(String(fields.get("code")).trim(), usingRecoveryCode);
        if (!result.ok) {
          if (result.error.code === "MFA_FLOW_EXPIRED") setMfa(undefined);
          setError(result.error);
        } else if (result.data.recoveryCodes?.length) {
          setMfa(undefined);
          setRecovery({ signedIn: result.data.signedIn, recoveryCodes: result.data.recoveryCodes });
        } else if (result.data.signedIn) router.replace("/staff");
      } else {
        const result = await staffLogin(fields);
        if (!result.ok) setError(result.error);
        else if (result.data.step === "authenticated") router.replace("/staff");
        else {
          setUsingRecoveryCode(!result.data.setup && !result.data.factors.totp);
          setMfa(result.data);
        }
      }
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  return <main className="staff-sign-in-main" id="staff-content">
      <div className="staff-sign-in-form">
        <div className="staff-mobile-brand"><StaffBrand /></div>
        <p className="staff-kicker">{localSchool ? localSchool.replaceAll("-", " ") : "School sign-in"}</p>
        <h2>{recovery ? "Save your recovery codes" : mfa?.setup ? "Set up your authenticator" : mfa ? "Verify your sign-in" : "Sign in to your school"}</h2>
        <ErrorNotice error={error} />
        {localSchool === "" && <Notice>Open your school’s local address to sign in. <a href="http://silica-staff-demo.localhost:3001/staff/sign-in">Open the demo school</a></Notice>}
        {recovery ? <div className="staff-stack">
          <p>Each line is one single-use recovery code. Save every phrase somewhere private.</p>
          <ul className="staff-recovery-codes" aria-label="Recovery codes">{recovery.recoveryCodes.map(code => <li key={code}><code>{code}</code></li>)}</ul>
          <button className="staff-button" disabled={busy} onClick={() => void continueAfterRecovery()}>I’ve saved my codes</button>
        </div> : pendingRecovery ? <button className="staff-button" disabled={busy} onClick={() => void continueAfterRecovery()}>Continue to workspace</button> : <form method="post" key={mfa ? "mfa" : "credentials"} className="staff-stack" onSubmit={(event) => void submit(event)}>
          <fieldset disabled={busy || !localSchool} className="staff-stack">
            {mfa ? <>
              {mfa.setup && <AuthenticatorSetup secret={mfa.setup.secret} uri={mfa.setup.otpauthUri} />}
              {usingRecoveryCode ? <label>Recovery code<input key="recovery" name="code" autoComplete="off" maxLength={160} required /></label> :
                <label>Authenticator code<input key="totp" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required /></label>}
              {mfa.factors.totp && mfa.factors.recoveryCode && <button className="staff-text-button" type="button" onClick={() => setUsingRecoveryCode(!usingRecoveryCode)}>
                {usingRecoveryCode ? "Use authenticator app" : "Use a recovery code"}
              </button>}
            </> : <>
              <label>School email<input name="email" type="email" autoComplete="username" required /></label>
              <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
            </>}
            <button className="staff-button" type="submit">{busy ? "Please wait…" : mfa ? "Verify code" : "Sign in"}</button>
          </fieldset>
          {mfa && <button className="staff-text-button" type="button" disabled={busy} onClick={() => { void restart(); }}>Start over</button>}
        </form>}
      </div>
    </main>;
}
