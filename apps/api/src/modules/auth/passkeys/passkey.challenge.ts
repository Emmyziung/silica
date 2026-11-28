export function passkeyChallengeTarget(input: {
  ceremony: "AUTHENTICATION" | "REGISTRATION";
  origin: string;
  rpId: string;
  userId: string;
  name?: string;
}): string {
  return JSON.stringify([
    "silica-webauthn-challenge-v1",
    input.ceremony,
    input.origin,
    input.rpId,
    input.userId,
    input.name ?? null,
  ]);
}
