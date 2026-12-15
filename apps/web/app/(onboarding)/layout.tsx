import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { portalRequest, PortalError } from "../server/express";
import { developmentPublicAlias } from "../server/public-app-origin";
import { PublicOriginRedirect } from "./public-origin-redirect";
import "../staff/staff.css";

export const metadata: Metadata = { title: "Silica school registration", referrer: "no-referrer", robots: { index: false, follow: false } };

export default async function OnboardingLayout({ children }: { children: ReactNode }) {
  try {
    await portalRequest("public");
  } catch (error) {
    if (!(error instanceof PortalError) || error.status !== 404) throw error;
    const origin = developmentPublicAlias((await headers()).get("host"));
    if (!origin) notFound();
    return <PublicOriginRedirect origin={origin} />;
  }
  return <div className="staff-root staff-workspace"><main className="staff-content staff-page">{children}</main></div>;
}
