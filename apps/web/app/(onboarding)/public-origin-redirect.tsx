"use client";

import { useEffect } from "react";

export function PublicOriginRedirect({ origin }: { origin: string }) {
  useEffect(() => {
    const destination = new URL(origin);
    const { pathname, search, hash } = window.location;
    destination.pathname = pathname;
    destination.search = search;
    destination.hash = hash;
    window.location.replace(destination.href);
  }, [origin]);

  return <main className="staff-root staff-content staff-page">
    <p>Opening school registration…</p>
    <a href={new URL("/register-school", origin).href}>Go to school registration</a>
  </main>;
}
