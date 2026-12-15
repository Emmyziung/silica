"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { StaffIcon } from "./staff-icon";

const adminTabs = [
  { href: "/staff/operations", label: "Operations", icon: "setup" },
  { href: "/staff/setup", label: "School setup", icon: "setup" },
  { href: "/staff/classes", label: "Classes", icon: "classes" },
  { href: "/staff/results", label: "Results", icon: "results" },
  { href: "/staff/teachers", label: "Teachers", icon: "teachers" },
  { href: "/staff/students", label: "Students", icon: "students" },
  { href: "/staff/credits", label: "Manage credits", icon: "credits" },
] as const;

export function StaffNav({ admin }: { admin: boolean }) {
  const pathname = usePathname();
  const active = admin && pathname === "/staff" ? "/staff/classes" : pathname;
  return <nav aria-label="Staff navigation">
    {admin ? adminTabs.map(({ href, label, icon }) => <Link key={href} prefetch={false} href={href}
      aria-current={active === href || active.startsWith(href + "/") ? "page" : undefined}>
      <StaffIcon name={icon} />{label}
    </Link>) : <><Link prefetch={false} href="/staff"
      aria-current={pathname === "/staff" || pathname === "/staff/results" || pathname.startsWith("/staff/results/") ? "page" : undefined}>
      Results
    </Link><Link prefetch={false} href="/staff/reports"
      aria-current={pathname === "/staff/reports" || pathname.startsWith("/staff/classes/") ? "page" : undefined}>Class reports</Link></>}
    <Link prefetch={false} href="/staff/jobs" aria-current={pathname === "/staff/jobs" || pathname.startsWith("/staff/jobs/") ? "page" : undefined}>Import jobs</Link>
  </nav>;
}
