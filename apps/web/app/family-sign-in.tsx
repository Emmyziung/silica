import { redirect } from "next/navigation";
import { PortalError, read } from "./server/express";
import { currentIdentity } from "./server/session";
import { FamilySignInForm } from "./family-sign-in-form";

export async function FamilySignIn({ portal }: { portal: "parent" | "student" }) {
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
  if (identity?.role === (portal === "parent" ? "GUARDIAN" : "STUDENT")) redirect("/" + portal);
  return <FamilySignInForm portal={portal} />;
}
