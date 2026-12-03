"use client";

import { PortalLoadError } from "../portal-error";

export default function StaffError({ reset }: { reset: () => void }) {
  return <PortalLoadError reset={reset} signIn="/staff/sign-in" />;
}
