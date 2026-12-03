import { redirect } from "next/navigation";
import { PortalError } from "../../server/express";
import { currentIdentity } from "../../server/session";
import { ParentSignInForm } from "./parent-sign-in-form";

export default async function ParentSignIn() {
  const identity = await currentIdentity().catch((error: unknown) => {
    if (error instanceof PortalError && error.code === "SCHOOL_ADDRESS_REQUIRED") return null;
    throw error;
  });
  if (identity?.role === "GUARDIAN") redirect("/parent");
  return <ParentSignInForm />;
}
