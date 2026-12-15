"use client";

import { PortalLoadError } from "../portal-error";

export default function ParentError({ reset }: { reset: () => void }) {
  return <PortalLoadError reset={reset} signIn="/student/sign-in" />;
}
