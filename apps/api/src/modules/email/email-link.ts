import { env } from "../../config/env.js";

export type AuthenticationEmailPage = "activate-account" | "verify-email" | "reset-password" | "verify-email-change";

interface AuthenticationLinkSecrets {
  challengeId: string;
  challengeSecret: string;
  flowId: string;
  flowToken: string;
}

export function buildAuthenticationEmailLink(
  origin: string,
  page: AuthenticationEmailPage,
  secrets: AuthenticationLinkSecrets,
): string {
  const link = new URL(`/${page}`, origin);
  const fragment = new URLSearchParams({
    challenge: secrets.challengeId,
    challenge_secret: secrets.challengeSecret,
    flow: secrets.flowId,
    flow_token: secrets.flowToken,
  });

  link.hash = fragment.toString();

  return link.toString();
}

export function buildPublicAuthenticationLink(
  page: "verify-email",
  secrets: AuthenticationLinkSecrets,
): string {
  return buildAuthenticationEmailLink(env.PUBLIC_APP_ORIGIN, page, secrets);
}

export function buildPlatformAuthenticationLink(
  page: "reset-password" | "verify-email-change",
  secrets: AuthenticationLinkSecrets,
): string {
  return buildAuthenticationEmailLink(env.PLATFORM_APP_ORIGIN, page, secrets);
}

export function buildTenantAuthenticationLink(
  schoolSlug: string,
  page: AuthenticationEmailPage,
  secrets: AuthenticationLinkSecrets,
): string {
  return buildAuthenticationEmailLink(tenantEmailOrigin(schoolSlug), page, secrets);
}

export function tenantEmailOrigin(schoolSlug: string) {
  return env.TENANT_APP_ORIGIN_TEMPLATE.replace("{schoolSlug}", schoolSlug);
}
