import { redirect } from "next/navigation";
import { PortalError, read } from "../../server/express";
import { currentIdentity } from "../../server/session";
import { ParentSignInForm } from "./parent-sign-in-form";

export default async function ParentSignIn() {
  const availability = await read<{ status: "ACTIVE" | "SUSPENDED" }>("tenant/availability").catch((error: unknown) => {
    if (error instanceof PortalError && error.status === 404) return null;
    throw error;
  });
  if (availability?.status === "SUSPENDED") return <main className="staff-root staff-content staff-page">
    <section className="staff-panel staff-stack staff-auth-panel"><h1>School access is paused</h1>
      <p>Contact your school for help.</p></section>
  </main>;
  const identity = await currentIdentity().catch((error: unknown) => {
    if (error instanceof PortalError && error.status === 404) return null;
    throw error;
  });
  if (identity?.role === "GUARDIAN") redirect("/parent");
  return <ParentSignInForm />;
}
