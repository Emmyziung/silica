import type { NextRequest } from "next/server";

const tenantHost = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.localhost:3001$/u;
const id = "[a-f0-9-]{36}";
const results = `academic/result-entry/terms/${id}`;
const offering = `${results}/offerings/${id}`;
const result = `${offering}/results/${id}`;
const term = `academic/terms/${id}`;
const contacts = `${results}/classes/${id}/contacts`;
const allowedRoutes: Record<string, RegExp> = {
  GET: new RegExp(`^(?:tenant|auth/(?:me|csrf-token|session/csrf-token)|guardian/students(?:/${id}/results)?|academic/(?:classes(?:/${id})?|students(?:/generated-id)?|subjects|staff|terms/active)|${term}/(?:credits(?:/students)?|enrollments|assignments|subject-offerings)|${results}/(?:lifecycle|offerings|queue|contact-classes)|${contacts}|${offering}(?:/roster(?:/${id})?|/rules)?|${result}(?:/publications)?)$`, "u"),
  POST: new RegExp(`^(?:auth/(?:login|logout|activate-account|recovery/(?:request|reset-password)|mfa/(?:recovery-code/verify|totp/(?:enrollment(?:/confirm)?|verify)))|academic/(?:classes(?:/starter)?|subjects|staff/invite|students(?:/import|/${id}/guardian)?)|${term}/(?:enrollments|class-teachers|assignments/${id}/replace)|${result}/(?:submit|sign-off|approve|publish))$`, "u"),
  PUT: new RegExp(`^(?:${term}/(?:credits/students/${id}|classes/${id}/subjects|teacher-subjects)|${results}/lifecycle|${result}|${offering}/roster/${id}/participation|${contacts}/${id})$`, "u"),
  PATCH: new RegExp(`^academic/(?:classes|students)/${id}$`, "u"),
  DELETE: new RegExp(`^academic/(?:classes/${id}|students/${id}/guardian)$`, "u"),
};

function error(status: number, code: string, message: string) {
  return Response.json({ error: { code, message } }, { status, headers: { "cache-control": "no-store" } });
}

async function forward(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const host = request.headers.get("host") ?? "";
  const match = tenantHost.exec(host);
  const path = (await context.params).path.join("/");
  if (process.env.NODE_ENV !== "development" || !match?.[1] || !allowedRoutes[request.method]?.test(path)) {
    return error(404, "STAFF_ROUTE_NOT_FOUND", "Open the staff portal on your school’s local address.");
  }

  const headers = new Headers({ "x-school-slug": match[1] });
  for (const key of ["cookie", "origin", "sec-fetch-site", "x-csrf-token", "content-type"]) {
    const value = request.headers.get(key);
    if (value !== null) headers.set(key, value);
  }
  const init: RequestInit = {
    method: request.method, headers, cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(10_000),
  };
  if (request.method !== "GET") {
    if (Number(request.headers.get("content-length")) > 100 * 1024) {
      return error(413, "PAYLOAD_TOO_LARGE", "The request is too large.");
    }
    init.body = await request.text();
    if (Buffer.byteLength(init.body) > 100 * 1024) return error(413, "PAYLOAD_TOO_LARGE", "The request is too large.");
  }

  try {
    const upstream = await fetch(`http://127.0.0.1:3000/api/v1/${path}${request.nextUrl.search}`, init);
    const outgoing = new Headers({ "cache-control": "no-store" });
    for (const key of ["content-type", "retry-after", "x-request-id"]) {
      const value = upstream.headers.get(key);
      if (value !== null) outgoing.set(key, value);
    }
    for (const cookie of upstream.headers.getSetCookie()) outgoing.append("set-cookie", cookie);
    return new Response(upstream.body, { status: upstream.status, headers: outgoing });
  } catch {
    return error(503, "STAFF_API_UNAVAILABLE", "The school service is unavailable. Check that the local API is running.");
  }
}

export { forward as GET, forward as POST, forward as PUT, forward as PATCH, forward as DELETE };
