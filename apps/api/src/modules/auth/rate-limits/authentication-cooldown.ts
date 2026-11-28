import { RateLimitedError } from "../../../shared/errors/http-errors.js";

export const AUTHENTICATION_COOLDOWN_MS = 60_000;

export function assertAuthenticationCooldown(at: Date, previousAt: Date | undefined): void {
  if (!previousAt) return;
  const remaining = previousAt.getTime() + AUTHENTICATION_COOLDOWN_MS - at.getTime();
  if (remaining > 0) throw new RateLimitedError(Math.ceil(remaining / 1_000));
}
