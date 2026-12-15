import "server-only";

import { cache } from "react";
import { cookies, headers } from "next/headers";
import { isIP } from "node:net";
import type { Page } from "../staff/staff-api";
import type { PortalFailure } from "./portal-errors";
import { publicAppOrigin } from "./public-app-origin";

const defaultTemplate = "http://{schoolSlug}.localhost:3001";
const platformDefault = "https://silica-ops.test:3443";
const slugPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const authCookieNames = new Set(["silica.sid", "silica.csrf", "__Host-silica.sid", "__Host-silica.csrf"]);
type Scope = "school" | "public" | "platform";

export class PortalError extends Error {
  constructor(readonly status: number, readonly code: string, message: string,
    readonly requestId?: string, readonly retryAfter?: string) {
    super(message);
  }

  toResponse(): PortalFailure {
    return { status: this.status, code: this.code, message: this.message,
      ...(this.requestId ? { requestId: this.requestId } : {}),
      ...(this.retryAfter ? { retryAfter: this.retryAfter } : {}) };
  }
}

function configurationError() {
  return new PortalError(503, "PORTAL_CONFIGURATION", "The school service is unavailable.");
}

export async function portalRequest(scope: Scope = "school") {
  const request = await headers();
  const template = process.env.TENANT_APP_ORIGIN_TEMPLATE ?? defaultTemplate;
  const fixedOrigin = scope === "public" ? publicAppOrigin() :
    process.env.PLATFORM_APP_ORIGIN ?? platformDefault;
  const marker = "silica-tenant-placeholder";
  let site: URL;
  let upstream: URL;
  try {
    if (scope === "school" && (template.match(/\{schoolSlug\}/gu) ?? []).length !== 1) throw Error();
    site = new URL(scope === "school" ? template.replace("{schoolSlug}", marker) : fixedOrigin);
    upstream = new URL(process.env.SILICA_API_ORIGIN ?? "http://127.0.0.1:3000");
    if ((scope === "school" && !site.hostname.startsWith(marker + ".")) || site.href !== site.origin + "/" ||
        !["http:", "https:"].includes(site.protocol) ||
        upstream.href !== upstream.origin + "/" || !["http:", "https:"].includes(upstream.protocol)) throw Error();
  } catch {
    throw configurationError();
  }

  const local = site.protocol === "http:" && (scope === "school" ? site.hostname === marker + ".localhost" :
    scope === "public" && ["127.0.0.1", "localhost"].includes(site.hostname));
  const localPlatform = scope === "platform" && site.origin === platformDefault && process.env.NODE_ENV === "development";
  if (!local && !localPlatform && (site.protocol !== "https:" || !process.env.SILICA_API_ORIGIN || process.env.SILICA_TRUST_INGRESS !== "1")) {
    throw configurationError();
  }
  const authority = request.get("host")?.toLowerCase() ?? "";
  const suffix = site.host.slice(marker.length);
  const slug = scope === "school" && authority.endsWith(suffix) ? authority.slice(0, -suffix.length) : undefined;
  if (scope === "school" ? !slug || !slugPattern.test(slug) : authority !== site.host) {
    throw new PortalError(404, "SCHOOL_ADDRESS_REQUIRED", "Open the portal on your school’s address.");
  }
  const origin = site.protocol + "//" + authority;
  const forwardedIp = localPlatform ? "127.0.0.1" : request.get("x-forwarded-for");
  if (!local && !localPlatform && (!forwardedIp || !isIP(forwardedIp) || request.get("x-forwarded-proto") !== "https")) {
    throw configurationError();
  }

  const store = await cookies();
  const rawCookies = request.get("cookie") ?? "";
  const entries = rawCookies.split(";");
  const invalidCookies = new Set<string>();
  const seen = new Set<string>();
  const jar = new Map<string, string>();
  const usable = (value: string) => /^[A-Za-z0-9._-]+$/u.test(value);
  if (rawCookies.length <= 8_192 && entries.length <= 64) {
    for (const entry of entries) {
      const separator = entry.indexOf("=");
      if (separator < 1) continue;
      const name = entry.slice(0, separator).trim();
      if (!authCookieNames.has(name)) continue;
      // Reject ambiguous or malformed values before Next can collapse duplicate cookie names.
      if (seen.has(name) || !usable(entry.slice(separator + 1).trim())) invalidCookies.add(name);
      seen.add(name);
    }
    // During an action re-render Next's cookie store also carries that action's updates.
    for (const { name, value } of store.getAll()) {
      if (authCookieNames.has(name) && (scope !== "public" || name.endsWith(".csrf")) &&
        !invalidCookies.has(name) && usable(value)) jar.set(name, value);
    }
  }
  return { request, store, jar, upstream, origin, authority, slug, local, localPlatform, forwardedIp, scope };
}

type Context = Awaited<ReturnType<typeof portalRequest>>;
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

async function requestExpress<T>(context: Context, path: string, method: Method = "GET", body?: object,
  csrfToken?: string, onCookie?: (line: string) => void, signal?: AbortSignal): Promise<T> {
  const prefix = context.scope === "school" ? "/api/v1/" : `/api/v1/${context.scope}/`;
  const url = new URL(prefix + path, context.upstream);
  if (url.origin !== context.upstream.origin || !url.pathname.startsWith(prefix) ||
    (context.scope === "school" && /^\/api\/v1\/(platform|public)(\/|$)/u.test(url.pathname))) throw configurationError();
  const outgoing = new Headers({ accept: "application/json" });
  if (context.local && context.slug) outgoing.set("x-school-slug", context.slug);
  else {
    outgoing.set("x-forwarded-host", context.authority);
    outgoing.set("x-forwarded-proto", context.local ? "http" : "https");
    outgoing.set("x-forwarded-for", context.local ? "127.0.0.1" : context.forwardedIp!);
  }
  const cookie = [...context.jar].map(([name, value]) => name + "=" + encodeURIComponent(value)).join("; ");
  if (cookie) outgoing.set("cookie", cookie);
  const binary = body instanceof Blob ? body : undefined;
  const payloadBody = binary ?? (body === undefined ? undefined : JSON.stringify(body));
  if (typeof payloadBody === "string" && Buffer.byteLength(payloadBody) > 100 * 1024) {
    throw new PortalError(413, "PAYLOAD_TOO_LARGE", "The request is too large.");
  }
  if (method !== "GET") {
    outgoing.set("origin", context.origin);
    outgoing.set("sec-fetch-site", "same-origin");
    outgoing.set("content-type", binary?.type ?? "application/json");
    if (csrfToken) outgoing.set("x-csrf-token", csrfToken);
  }

  let response: Response;
  try {
    response = await fetch(url, { method, headers: outgoing, cache: "no-store", redirect: "manual",
      ...(payloadBody === undefined ? {} : { body: payloadBody }), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000) });
  } catch {
    throw new PortalError(503, "STAFF_API_UNAVAILABLE", "The school service is unavailable.");
  }
  if (onCookie) response.headers.getSetCookie().forEach(onCookie);
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || !Object.hasOwn(payload, "data")) {
    throw new PortalError(response.ok ? 502 : response.status, payload?.error?.code ?? "STAFF_REQUEST_FAILED",
      payload?.error?.message ?? "The school service returned an unexpected response.",
      response.headers.get("x-request-id") ?? undefined, response.headers.get("retry-after") ?? undefined);
  }
  return payload as T;
}

const readContext = cache(portalRequest);
const readResponse = cache(async (path: string, scope: Scope = "school") => requestExpress(await readContext(scope), path));

export async function read<T>(path: string, scope?: Scope) {
  return ((await readResponse(path, scope)) as { data: T }).data;
}

export async function readFresh<T>(path: string, signal: AbortSignal) {
  const context = await portalRequest();
  const { data } = await requestExpress<{ data: T }>(context, path, "GET", undefined, undefined, undefined, signal);
  return data;
}

export function list<T>(path: string, page = 1, pageSize = 25, scope?: Scope) {
  const query = path.includes("?") ? "&" : "?";
  return readResponse(path + query + "page=" + page + "&pageSize=" + pageSize, scope) as Promise<Page<T>>;
}

export async function all<T>(path: string, scope?: Scope) {
  const first = await list<T>(path, 1, 100, scope);
  const data = [...first.data];
  for (let page = 2; (page - 1) * first.meta.pageSize < first.meta.total; page++) {
    data.push(...(await list<T>(path, page, 100, scope)).data);
  }
  return data;
}

function authCookie(line: string) {
  const [pair, ...attributes] = line.split(";");
  if (!pair) return;
  const separator = pair.indexOf("=");
  const name = pair.slice(0, separator);
  if (separator < 1 || !authCookieNames.has(name)) return;
  const value = decodeURIComponent(pair.slice(separator + 1));
  const flags = new Map(attributes.map((attribute) => {
    const [key, value] = attribute.trim().split("=", 2);
    return [key?.toLowerCase(), value];
  }));
  const rawExpiry = flags.get("expires");
  const expires = rawExpiry ? new Date(rawExpiry) : undefined;
  const rawMaxAge = flags.get("max-age");
  const maxAge = rawMaxAge === undefined ? undefined : Number(rawMaxAge);
  const sameSite = flags.get("samesite")?.toLowerCase();
  if (flags.has("domain") || flags.get("path") !== "/" || sameSite !== "lax" ||
      (name.startsWith("__Host-") && !flags.has("secure")) ||
      (name.endsWith(".sid") && !flags.has("httponly")) ||
      (expires && Number.isNaN(expires.getTime())) || (maxAge !== undefined && !Number.isInteger(maxAge))) throw configurationError();
  const options = { name, value, path: "/", httpOnly: flags.has("httponly"), secure: flags.has("secure"),
    sameSite, ...(expires ? { expires } : {}), ...(maxAge === undefined ? {} : { maxAge }) } as const;
  return { options, expired: (maxAge !== undefined && maxAge <= 0) || (expires !== undefined && expires.getTime() <= Date.now()) };
}

export async function actionConnection(scope: Scope = "school") {
  const context = await portalRequest(scope);
  if (context.request.get("origin") !== context.origin || context.request.get("sec-fetch-site") !== "same-origin") {
    throw new PortalError(403, "CSRF_VALIDATION_FAILED", "The request could not be verified.");
  }
  const pending = new Map<string, NonNullable<ReturnType<typeof authCookie>>["options"]>();
  const record = (line: string) => {
    const entry = authCookie(line);
    if (!entry) return;
    const { options, expired } = entry;
    if (expired) context.jar.delete(options.name);
    else context.jar.set(options.name, options.value);
    pending.set(options.name, context.localPlatform ? { ...options, secure: true } : options);
  };

  return {
    store: context.store,
    secure: !context.local,
    async get<T>(path: string) {
      return (await requestExpress<{ data: T }>(context, path, "GET", undefined, undefined, record)).data;
    },
    async write<T>(path: string, method: Exclude<Method, "GET">, body: object, mode: "session" | "preauth" = "session") {
      const pathToToken = scope === "public" ? "csrf-token" : mode === "session" ? "auth/session/csrf-token" : "auth/csrf-token";
      const { data: { csrfToken } } = await requestExpress<{ data: { csrfToken: string } }>(context, pathToToken,
        "GET", undefined, undefined, record);
      return (await requestExpress<{ data: T }>(context, path, method, body, csrfToken, record)).data;
    },
    commitCookies() {
      for (const cookie of pending.values()) context.store.set(cookie);
      pending.clear();
    },
  };
}

export type ActionConnection = Awaited<ReturnType<typeof actionConnection>>;

export async function clearExpiredSession() {
  const context = await portalRequest();
  if (!hasSessionCookie(context)) return context.origin;
  const pending: NonNullable<ReturnType<typeof authCookie>>["options"][] = [];
  try {
    await requestExpress(context, "auth/me", "GET", undefined, undefined, (line) => {
      const cookie = authCookie(line);
      if (cookie?.expired) pending.push(cookie.options);
    });
  } catch (error) {
    if (!(error instanceof PortalError) || error.status !== 401) throw error;
    for (const cookie of pending) context.store.set(cookie);
  }
  return context.origin;
}

export function hasSessionCookie(context: Context) {
  return context.jar.has("silica.sid") || context.jar.has("__Host-silica.sid");
}

export function staffRecoveryCookie(secure: boolean) {
  return { name: secure ? "__Host-silica.web-recovery" : "silica.web-recovery", path: "/", httpOnly: true,
    secure, sameSite: "strict" as const };
}
