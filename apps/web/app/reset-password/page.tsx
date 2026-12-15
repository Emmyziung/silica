import type { Metadata } from "next";
import { AuthEmailPassword } from "../auth-email-password";
import { OperatorRecovery } from "../platform/operator-recovery";
import { isOperatorAddress, requireOperatorAddress } from "../server/operator-session";
import "../staff/staff.css";

export const metadata: Metadata = { title: "Reset password", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function ResetPassword() {
  if (!await isOperatorAddress()) return <AuthEmailPassword mode="reset" />;
  await requireOperatorAddress();
  return <div className="staff-root staff-workspace"><main className="staff-content staff-page"><OperatorRecovery mode="reset" /></main></div>;
}
