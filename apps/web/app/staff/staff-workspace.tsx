"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { read, write } from "./staff-api";
import type { Identity, School, Term } from "./staff-api";
import { ErrorNotice, Notice, StaffBrand, useResource } from "./staff-ui";

type Workspace = { identity: Identity; school: School; term: Term | null };
const StaffContext = createContext<Workspace | null>(null);

export function useStaff() {
  const value = useContext(StaffContext);
  if (!value) throw new Error("The staff workspace is missing.");
  return value;
}

export function StaffWorkspace({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [signOutError, setSignOutError] = useState<unknown>();
  const load = useCallback(async () => {
    const identity = await read<Identity>("auth/me");
    if (identity.role !== "SCHOOL_ADMIN" && identity.role !== "TEACHER") throw new Error("This workspace is for school staff.");
    const [school, term] = await Promise.all([read<School>("tenant"), read<Term | null>("academic/terms/active")]);
    return { identity, school, term };
  }, []);
  useEffect(() => {
    const returnToSignIn = () => {
      setSessionExpired(true);
      router.replace("/staff/sign-in");
    };
    window.addEventListener("staff-session-expired", returnToSignIn);
    return () => window.removeEventListener("staff-session-expired", returnToSignIn);
  }, [router]);
  const { data, error, reload } = useResource(load);
  const admin = data?.identity.role === "SCHOOL_ADMIN";
  const workspaceAvailable = Boolean(data && !error && !sessionExpired);
  const activeTab = (route: string) => pathname === route || pathname.startsWith(`${route}/`) ? "page" : undefined;
  const signOut = async () => {
    setSigningOut(true);
    setSignOutError(undefined);
    try {
      await write("auth/logout", "POST", {});
      router.replace("/staff/sign-in");
    } catch (failure) {
      setSignOutError(failure);
      setSigningOut(false);
    }
  };

  return <div className="staff-workspace">
    <a className="staff-skip-link" href="#staff-content">Skip to content</a>
    <header className="staff-header">
      <div className="staff-header-inner">
        <StaffBrand />
        {workspaceAvailable && <div className="staff-header-account">
          <button className="staff-button staff-button-secondary" disabled={signingOut} onClick={() => void signOut()}>{signingOut ? "Signing out…" : "Sign out"}</button>
        </div>}
      </div>
    </header>
    <div className={`staff-shell${workspaceAvailable ? "" : " staff-shell-pending"}`}>
      {workspaceAvailable && data && <aside className="staff-sidebar">
        <p className="staff-school-name">{data.school.name}</p>
        <nav aria-label="Staff navigation">
          {admin && <Link href="/staff/classes" aria-current={pathname === "/staff" ? "page" : activeTab("/staff/classes")}>Classes</Link>}
          <Link href={admin ? "/staff/results" : "/staff"} aria-current={pathname === "/staff" && !admin ? "page" : activeTab("/staff/results")}>Results</Link>
          {admin && <>
            <Link href="/staff/teachers" aria-current={activeTab("/staff/teachers")}>Teachers</Link>
            <Link href="/staff/students" aria-current={activeTab("/staff/students")}>Students</Link>
            <Link href="/staff/credits" aria-current={activeTab("/staff/credits")}>Manage credits</Link>
          </>}
        </nav>
      </aside>}
      <main className="staff-content" id="staff-content" tabIndex={-1}>
        <ErrorNotice error={signOutError} />
        {sessionExpired ? <Notice>Opening sign-in…</Notice> : error ? <>
          <ErrorNotice error={error} />
          <div className="staff-actions"><button className="staff-button" onClick={reload}>Try again</button><Link href="/staff/sign-in">Go to sign-in</Link></div>
        </> : !data ? <Notice>Opening your workspace…</Notice> : !data.term && !admin ? <>
          <h1>No active term</h1><Notice>Ask your school administrator to activate a term before you work with school results.</Notice>
        </> : <StaffContext.Provider value={data}>{children}</StaffContext.Provider>}
      </main>
    </div>
  </div>;
}
