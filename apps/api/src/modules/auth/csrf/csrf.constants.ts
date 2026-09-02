export const PRODUCTION_CSRF_COOKIE_NAME = "__Host-silica.csrf";
export const DEVELOPMENT_CSRF_COOKIE_NAME = "silica.csrf";

export function csrfCookieName(nodeEnvironment: string): string {
  return nodeEnvironment === "production"
    ? PRODUCTION_CSRF_COOKIE_NAME
    : DEVELOPMENT_CSRF_COOKIE_NAME;
}

export const CSRF_HEADER_NAME = "x-csrf-token";
export const CSRF_TOKEN_LIFETIME_MILLISECONDS = 2 * 60 * 60_000;
export const CSRF_CLOCK_LEEWAY_MILLISECONDS = 30_000;
