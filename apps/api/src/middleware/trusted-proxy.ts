import { isIP } from "node:net";

import type { RequestHandler } from "express";

import { BadRequestError } from "../shared/errors/http-errors.js";
import { canonicalIpAddress } from "../shared/http/ip-address.js";

export function createProxyTrust(addresses: readonly string[] = []) {
  const trusted = new Set(addresses.map(canonicalIpAddress).filter((address) => address !== undefined));
  return (address: string | undefined): boolean => {
    const canonical = canonicalIpAddress(address);
    return canonical !== undefined && trusted.has(canonical);
  };
}

function isForwardedHost(value: string | string[]): boolean {
  if (typeof value !== "string" || !/^[A-Za-z0-9.:\[\]-]+$/u.test(value)) return false;
  try {
    return new URL(`https://${value}`).hostname.length > 0;
  } catch {
    return false;
  }
}

function isForwardedIpChain(value: string | string[]): boolean {
  return typeof value === "string" && value.split(",").every((entry) =>
    !entry.includes("%") && isIP(entry.trim()) !== 0,
  );
}

export function validateForwardedHeaders(isTrusted: ReturnType<typeof createProxyTrust>): RequestHandler {
  return (request, _response, next) => {
    if (!isTrusted(request.socket.remoteAddress)) return next();

    const host = request.headers["x-forwarded-host"];
    const protocol = request.headers["x-forwarded-proto"];
    const clientAddresses = request.headers["x-forwarded-for"];
    if (
      (host !== undefined && !isForwardedHost(host)) ||
      (protocol !== undefined && protocol !== "http" && protocol !== "https") ||
      (clientAddresses !== undefined && !isForwardedIpChain(clientAddresses))
    ) {
      return next(new BadRequestError({ message: "The proxy request headers are invalid." }));
    }
    return next();
  };
}
