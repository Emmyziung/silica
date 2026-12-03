"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function StaffNav({ admin }: { admin: boolean }) {
  const pathname = usePathname();
  const tab = (route: string) => pathname === route || (route !== "/staff" && pathname.startsWith(route + "/")) ? "page" : undefined;
  return <nav aria-label="Staff navigation">
    {admin && <Link prefetch={false} href="/staff/classes" aria-current={pathname === "/staff" ? "page" : tab("/staff/classes")}>Classes</Link>}
    <Link prefetch={false} href={admin ? "/staff/results" : "/staff"} aria-current={!admin && pathname === "/staff" ? "page" : tab("/staff/results")}>Results</Link>
    {admin && <>
      <Link prefetch={false} href="/staff/teachers" aria-current={tab("/staff/teachers")}>Teachers</Link>
      <Link prefetch={false} href="/staff/students" aria-current={tab("/staff/students")}>Students</Link>
      <Link prefetch={false} href="/staff/credits" aria-current={tab("/staff/credits")}>Manage credits</Link>
    </>}
  </nav>;
}
