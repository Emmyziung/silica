import { NextResponse, type NextRequest } from "next/server";
import { clearExpiredSession } from "../server/express";

export async function GET(request: NextRequest) {
  const portal = request.nextUrl.searchParams.get("portal");
  const path = portal === "parent" || portal === "student" ? `/${portal}/sign-in` : "/staff/sign-in";
  const origin = await clearExpiredSession();
  return NextResponse.redirect(new URL(path, origin), { headers: { "cache-control": "no-store" } });
}
