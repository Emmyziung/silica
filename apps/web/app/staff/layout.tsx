import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./staff.css";
import "./classes/classes.css";
import "./classes/class-dialog.css";
import "./classes/class-results.css";

export const metadata: Metadata = {
  title: "LMX Staff Portal",
  robots: { index: false, follow: false },
};

export default function StaffLayout({ children }: { children: ReactNode }) {
  return <div className="staff-root">{children}</div>;
}
