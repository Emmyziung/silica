"use client";

import Link from "next/link";
import { Notice } from "./staff/staff-ui";

export function PortalLoadError({ reset, signIn }: { reset: () => void; signIn: "/staff/sign-in" | "/parent/sign-in" | "/student/sign-in" }) {
  return <main className="staff-content staff-stack">
    <Notice kind="error">The school service could not load this page.</Notice>
    <div className="staff-actions">
      <button type="button" className="staff-button" onClick={reset}>Try again</button>
      <Link href={signIn}>Go to sign-in</Link>
    </div>
  </main>;
}
