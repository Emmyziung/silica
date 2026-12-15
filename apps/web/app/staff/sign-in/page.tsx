import { redirect } from "next/navigation";
import { portalRequest, PortalError, read, staffRecoveryCookie } from "../../server/express";
import { currentIdentity, isStaff } from "../../server/session";
import { StaffBrand } from "../staff-ui";
import { StaffSignInForm } from "./staff-sign-in-form";

export default async function StaffSignIn() {
  let localSchool = "";
  let pendingRecovery = false;
  let unavailable: "suspended" | "unknown" | undefined;
  try {
    const context = await portalRequest();
    localSchool = context.slug ?? "";
    const recovery = context.store.get(staffRecoveryCookie(!context.local).name)?.value;
    pendingRecovery = recovery === "1" || recovery === "setup";
    const availability = await read<{ status: "ACTIVE" | "SUSPENDED" }>("tenant/availability");
    if (availability.status === "SUSPENDED") unavailable = "suspended";
  } catch (error) {
    if (!(error instanceof PortalError) || error.status !== 404) throw error;
    if (localSchool) unavailable = "unknown";
  }
  if (localSchool && !unavailable) {
    const identity = await currentIdentity();
    if (identity && isStaff(identity) && !pendingRecovery) redirect("/staff");
    pendingRecovery = Boolean(pendingRecovery && identity && isStaff(identity));
  }
  return <div className="staff-sign-in">
    <aside className="staff-sign-in-aside">
      <StaffBrand />
      <div>
        <p className="staff-kicker">School results workspace</p>
        <h1>From the first mark<br />to the official result.</h1>
        <p>Enter scores, check results, and complete your part of the term’s review in one place.</p>
      </div>
      <span className="staff-sign-in-aside-note">LMX · Staff access</span>
    </aside>
    <StaffSignInForm localSchool={localSchool} pendingRecovery={pendingRecovery && !unavailable} unavailable={unavailable} />
  </div>;
}
