import type { Request } from "express";

const MAXIMUM_COOKIE_HEADER_LENGTH = 8_192;
const MAXIMUM_COOKIE_COUNT = 64;

export function readCookie(
  request: Pick<Request, "headers">,
  name: string,
): string | undefined {
  const header = request.headers.cookie;

  if (
    typeof header !== "string" ||
    header.length === 0 ||
    header.length > MAXIMUM_COOKIE_HEADER_LENGTH
  ) {
    return undefined;
  }

  const entries = header.split(";");

  if (entries.length > MAXIMUM_COOKIE_COUNT) {
    return undefined;
  }

  let value: string | undefined;

  for (const entry of entries) {
    const separator = entry.indexOf("=");

    if (separator < 1 || entry.slice(0, separator).trim() !== name) {
      continue;
    }

    if (value !== undefined) {
      return undefined;
    }

    const candidate = entry.slice(separator + 1).trim();

    if (!candidate || /[\u0000-\u001F\u007F\s;,]/u.test(candidate)) {
      return undefined;
    }

    value = candidate;
  }

  return value;
}
