import type { Metadata } from "next";
import type { ReactNode } from "react";
import "../staff/staff.css";

export const metadata: Metadata = { title: "Parent results", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function ParentLayout({ children }: { children: ReactNode }) {
  return <div className="staff-root staff-workspace">{children}</div>;
}
