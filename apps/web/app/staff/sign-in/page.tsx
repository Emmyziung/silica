"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { read, write } from "../staff-api";
import type { Identity } from "../staff-api";
import { ErrorNotice, Notice, StaffBrand } from "../staff-ui";
import { AuthenticatorSetup } from "./authenticator-setup";

type Flow = { id: string; token: string; expiresAt: string };
type LoginReply = { status: "AUTHENTICATED" } | {
  status: "PRE_AUTHENTICATION_REQUIRED";
  next: "MFA" | "MFA_ENROLLMENT";
  flow: Flow;
  availableFactors: { totp: boolean; recoveryCode: boolean };
};
type MfaStep = { flow: Flow; csrfToken: string; setup?: { secret: string; otpauthUri: string }; totp?: boolean; recoveryCode?: boolean };
type MfaReply = { status: "AUTHENTICATED" | "LOGIN_REQUIRED"; recoveryCodes?: string[] };

export default function StaffSignIn() {
  const router = useRouter();
  const [localSchool, setLocalSchool] = useState<string>();
  const [mfa, setMfa] = useState<MfaStep>();
  const [recovery, setRecovery] = useState<MfaReply>();
  const [usingRecoveryCode, setUsingRecoveryCode] = useState(false);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const slug = /^([a-z0-9-]+)\.localhost$/u.exec(window.location.hostname)?.[1];
    setLocalSchool(slug ?? "");
    if (slug) void read<Identity>("auth/me", false).then(({ role }) => {
      if (role === "SCHOOL_ADMIN" || role === "TEACHER") router.replace("/staff");
    }).catch(() => {});
  }, [router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError(undefined);
    try {
      if (mfa) {
        if (Date.now() >= Date.parse(mfa.flow.expiresAt)) {
          setMfa(undefined);
          throw new Error("The sign-in attempt expired. Enter your email and password to begin again.");
        }
        const action = mfa.setup ? "totp/enrollment/confirm" : usingRecoveryCode ? "recovery-code/verify" : "totp/verify";
        const reply = await write<MfaReply>(`auth/mfa/${action}`, "POST", {
          flow: { id: mfa.flow.id, token: mfa.flow.token }, code: String(fields.get("code")).trim(),
        }, mfa.csrfToken);
        if (reply.recoveryCodes?.length) {
          setMfa(undefined);
          setRecovery(reply);
        } else if (reply.status === "AUTHENTICATED") router.replace("/staff");
        else {
          setMfa(undefined);
          throw new Error("Sign in again to finish opening your workspace.");
        }
        return;
      }

      const { csrfToken } = await read<{ csrfToken: string }>("auth/csrf-token", false);
      const reply = await write<LoginReply>("auth/login", "POST", {
        identifier: String(fields.get("email")).trim(), password: String(fields.get("password")),
      }, csrfToken);
      if (reply.status === "AUTHENTICATED") {
        router.replace("/staff");
      } else if (reply.next === "MFA_ENROLLMENT") {
        const setup = await write<{ secret: string; otpauthUri: string }>("auth/mfa/totp/enrollment", "POST", {
          flow: { id: reply.flow.id, token: reply.flow.token },
        }, csrfToken);
        setUsingRecoveryCode(false);
        setMfa({ flow: reply.flow, csrfToken, setup });
      } else if (reply.availableFactors.totp || reply.availableFactors.recoveryCode) {
        setUsingRecoveryCode(!reply.availableFactors.totp);
        setMfa({ flow: reply.flow, csrfToken, ...reply.availableFactors });
      } else {
        throw new Error("This account needs its enrolled sign-in method. This staff preview supports authenticator apps.");
      }
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  return <div className="staff-sign-in">
    <aside className="staff-sign-in-aside">
      <StaffBrand />
      <div>
        <p className="staff-kicker">School results workspace</p>
        <h1>From the first mark<br />to the official result.</h1>
        <p>Enter scores, check results, and complete your part of the term’s review in one place.</p>
      </div>
      <span className="staff-sign-in-aside-note">LMX · Staff access</span>
    </aside>
    <main className="staff-sign-in-main" id="staff-content">
      <div className="staff-sign-in-form">
        <div className="staff-mobile-brand"><StaffBrand /></div>
        <p className="staff-kicker">{localSchool ? localSchool.replaceAll("-", " ") : "School sign-in"}</p>
        <h2>{recovery ? "Save your recovery codes" : mfa?.setup ? "Set up your authenticator" : mfa ? "Verify your sign-in" : "Sign in to your school"}</h2>
        <ErrorNotice error={error} />
        {localSchool === "" && <Notice>Open your school’s local address to sign in. <a href="http://silica-staff-demo.localhost:3001/staff/sign-in">Open the demo school</a></Notice>}
        {recovery ? <div className="staff-stack">
          <p>Each line is one single-use recovery code. Save every phrase somewhere private.</p>
          <ul className="staff-recovery-codes" aria-label="Recovery codes">{recovery.recoveryCodes?.map(code => <li key={code}><code>{code}</code></li>)}</ul>
          <button className="staff-button" onClick={() => {
            setRecovery(undefined);
            if (recovery.status === "AUTHENTICATED") router.replace("/staff");
          }}>I’ve saved my codes</button>
        </div> : <form method="post" key={mfa ? "mfa" : "credentials"} className="staff-stack" onSubmit={(event) => void submit(event)}>
          <fieldset disabled={busy || !localSchool} className="staff-stack">
            {mfa ? <>
              {mfa.setup && <AuthenticatorSetup secret={mfa.setup.secret} uri={mfa.setup.otpauthUri} />}
              {usingRecoveryCode ? <label>Recovery code<input key="recovery" name="code" autoComplete="off" maxLength={160} required /></label> :
                <label>Authenticator code<input key="totp" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required /></label>}
              {mfa.totp && mfa.recoveryCode && <button className="staff-text-button" type="button" onClick={() => setUsingRecoveryCode(!usingRecoveryCode)}>
                {usingRecoveryCode ? "Use authenticator app" : "Use a recovery code"}
              </button>}
            </> : <>
              <label>School email<input name="email" type="email" autoComplete="username" required /></label>
              <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
            </>}
            <button className="staff-button" type="submit">{busy ? "Please wait…" : mfa ? "Verify code" : "Sign in"}</button>
          </fieldset>
          {mfa && <button className="staff-text-button" type="button" disabled={busy} onClick={() => { setMfa(undefined); setUsingRecoveryCode(false); setError(undefined); }}>Start over</button>}
        </form>}
      </div>
    </main>
  </div>;
}
