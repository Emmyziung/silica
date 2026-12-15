"use client";

import { useRouter } from "next/navigation";
import { useActionState } from "react";
import { signOut } from "./server/auth-actions";
import type { PortalFailure } from "./server/portal-errors";
import { ErrorNotice } from "./staff/staff-ui";

export function SignOutButton({ portal }: { portal: "staff" | "parent" | "student" }) {
  const router = useRouter();
  const [error, action, pending] = useActionState<PortalFailure | undefined, FormData>(async () => {
    const result = await signOut(portal);
    if (result.ok || result.error.signIn) {
      router.replace("/" + portal + "/sign-in");
      return;
    }
    return result.error;
  }, undefined);
  return <form action={action}>
    <button className="staff-button staff-button-secondary" disabled={pending}>{pending ? "Signing out…" : "Sign out"}</button>
    <ErrorNotice error={error} />
  </form>;
}
