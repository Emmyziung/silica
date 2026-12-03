import { NextResponse, type NextRequest } from "next/server";
import { clearExpiredSession } from "../server/express";

export async function GET(request: NextRequest) {
  const path = request.nextUrl.searchParams.get("portal") === "parent" ? "/parent/sign-in" : "/staff/sign-in";
  const origin = await clearExpiredSession();
  return NextResponse.redirect(new URL(path, origin), { headers: { "cache-control": "no-store" } });
}
