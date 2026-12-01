import type { Metadata } from "next";
import { AuthEmailPassword } from "../auth-email-password";
import "../staff/staff.css";

export const metadata: Metadata = { title: "Activate account", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function ActivateAccount() { return <AuthEmailPassword mode="activate" />; }
