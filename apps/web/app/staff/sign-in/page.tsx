import { redirect } from "next/navigation";
import { portalRequest, PortalError, staffRecoveryCookie } from "../../server/express";
import { currentIdentity, isStaff } from "../../server/session";
import { StaffBrand } from "../staff-ui";
import { StaffSignInForm } from "./staff-sign-in-form";

export default async function StaffSignIn() {
  let localSchool = "";
  let pendingRecovery = false;
  try {
    const context = await portalRequest();
    localSchool = context.slug;
    pendingRecovery = context.store.get(staffRecoveryCookie(!context.local).name)?.value === "1";
  } catch (error) {
    if (!(error instanceof PortalError) || error.code !== "SCHOOL_ADDRESS_REQUIRED") throw error;
  }
  if (localSchool) {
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
    <StaffSignInForm localSchool={localSchool} pendingRecovery={pendingRecovery} />
  </div>;
}
