import { performance } from "node:perf_hooks";
import { setTimeout } from "node:timers/promises";

const PUBLIC_AUTH_RESPONSE_FLOOR_MS = 150;

export async function waitForPublicAuthResponse(startedAt: number): Promise<void> {
  const remaining = PUBLIC_AUTH_RESPONSE_FLOOR_MS - (performance.now() - startedAt);
  if (remaining > 0) await setTimeout(remaining);
}
