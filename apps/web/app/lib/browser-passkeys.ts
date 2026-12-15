"use client";

function base64url(value: ArrayBuffer) {
  return btoa(Array.from(new Uint8Array(value), (byte) => String.fromCharCode(byte)).join(""))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

function bytes(value: string) {
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (character) => character.charCodeAt(0));
}

function requirePasskeys() {
  if (typeof PublicKeyCredential === "undefined" || !navigator.credentials) {
    throw new Error("Open this page in a browser that supports passkeys.");
  }
}

function credentialFields(credential: PublicKeyCredential) {
  return { id: credential.id, rawId: base64url(credential.rawId), type: "public-key",
    clientExtensionResults: credential.getClientExtensionResults() };
}

export async function getPasskey(options: PublicKeyCredentialRequestOptionsJSON) {
  requirePasskeys();
  const { challenge, allowCredentials, rpId, timeout, userVerification } = options;
  const publicKey: PublicKeyCredentialRequestOptions = typeof PublicKeyCredential.parseRequestOptionsFromJSON === "function"
    ? PublicKeyCredential.parseRequestOptionsFromJSON(options)
    : { challenge: bytes(challenge), ...(rpId ? { rpId } : {}), ...(timeout === undefined ? {} : { timeout }),
      ...(allowCredentials ? { allowCredentials: allowCredentials.map(({ id }) => ({ id: bytes(id), type: "public-key" })) } : {}),
      ...(userVerification === "required" ? { userVerification } : {}) };
  const credential = await navigator.credentials.get({ publicKey });
  if (!(credential instanceof PublicKeyCredential) || !(credential.response instanceof AuthenticatorAssertionResponse)) {
    throw new Error("No passkey verification was returned.");
  }
  const response = credential.response;
  return { ...credentialFields(credential), response: { authenticatorData: base64url(response.authenticatorData),
    clientDataJSON: base64url(response.clientDataJSON), signature: base64url(response.signature),
    userHandle: response.userHandle ? base64url(response.userHandle) : null } };
}

export async function createPasskey(options: PublicKeyCredentialCreationOptionsJSON) {
  requirePasskeys();
  const { challenge, user, rp, pubKeyCredParams, excludeCredentials, timeout } = options;
  const publicKey: PublicKeyCredentialCreationOptions = typeof PublicKeyCredential.parseCreationOptionsFromJSON === "function"
    ? PublicKeyCredential.parseCreationOptionsFromJSON(options)
    : { challenge: bytes(challenge), user: { ...user, id: bytes(user.id) }, rp, ...(timeout === undefined ? {} : { timeout }),
      pubKeyCredParams: pubKeyCredParams.map(({ alg }) => ({ alg, type: "public-key" })),
      ...(excludeCredentials ? { excludeCredentials: excludeCredentials.map(({ id }) => ({ id: bytes(id), type: "public-key" })) } : {}),
      attestation: "none", authenticatorSelection: { residentKey: "preferred", userVerification: "required" } };
  const credential = await navigator.credentials.create({ publicKey });
  if (!(credential instanceof PublicKeyCredential) || !(credential.response instanceof AuthenticatorAttestationResponse)) {
    throw new Error("No passkey registration was returned.");
  }
  const response = credential.response;
  const transports = response.getTransports?.().filter((transport) =>
    ["ble", "cable", "hybrid", "internal", "nfc", "smart-card", "usb"].includes(transport));
  return { ...credentialFields(credential), response: { attestationObject: base64url(response.attestationObject),
    clientDataJSON: base64url(response.clientDataJSON), ...(transports ? { transports } : {}) } };
}
