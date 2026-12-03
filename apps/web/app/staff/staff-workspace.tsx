import type { ReactNode } from "react";
import { SignOutButton } from "../sign-out-button";
import { pageData, staffContext } from "../server/session";
import { StaffNav } from "./staff-nav";
import { Notice, StaffBrand } from "./staff-ui";

export async function StaffWorkspace({ children }: { children: ReactNode }) {
  const { school, identity, term } = await pageData("staff", staffContext);
  const admin = identity.role === "SCHOOL_ADMIN";
  return <div className="staff-workspace">
    <a className="staff-skip-link" href="#staff-content">Skip to content</a>
    <header className="staff-header">
      <div className="staff-header-inner">
        <StaffBrand />
        <div className="staff-header-account"><SignOutButton portal="staff" /></div>
      </div>
    </header>
    <div className="staff-shell">
      <aside className="staff-sidebar">
        <p className="staff-school-name">{school.name}</p>
        <StaffNav admin={admin} />
      </aside>
      <main className="staff-content" id="staff-content" tabIndex={-1}>
        {!term && !admin ? <><h1>No active term</h1><Notice>Ask your school administrator to activate a term before you work with school results.</Notice></> : children}
      </main>
    </div>
  </div>;
}
