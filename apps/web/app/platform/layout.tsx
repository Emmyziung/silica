import type { Metadata } from "next";
import type { ReactNode } from "react";
import { requireOperatorAddress } from "../server/operator-session";
import "../staff/staff.css";

export const metadata: Metadata = {
  title: "Silica platform operations", robots: { index: false, follow: false }, referrer: "no-referrer",
};

export default async function PlatformLayout({ children }: { children: ReactNode }) {
  await requireOperatorAddress();
  return <div className="staff-root staff-workspace"><main className="staff-content staff-page">{children}</main></div>;
}
