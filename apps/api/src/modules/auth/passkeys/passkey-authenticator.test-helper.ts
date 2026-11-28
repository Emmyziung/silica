import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { isoCBOR } from "@simplewebauthn/server/helpers";

const USER_PRESENT = 0x01;
const USER_VERIFIED = 0x04;
const ATTESTED_CREDENTIAL_DATA = 0x40;

function clientData(
  type: "webauthn.create" | "webauthn.get",
  challenge: string,
  origin: string,
): Buffer {
  return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
}

function authenticatorData(rpId: string, flags: number, counter: number): Buffer {
  const metadata = Buffer.alloc(5);
  metadata[0] = flags;
  metadata.writeUInt32BE(counter, 1);
  return Buffer.concat([createHash("sha256").update(rpId).digest(), metadata]);
}

// The test owns its ephemeral credential. Its private key stays inside this
// helper and is used only to sign assertions for the integration test.
export function createTestAuthenticator() {
  const credentialId = randomBytes(32);
  const id = credentialId.toString("base64url");
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y } = publicKey.export({ format: "jwk" });
  if (!x || !y) {
    throw new Error("The test authenticator requires a P-256 public key.");
  }
  const coseKey = isoCBOR.encode(new Map<number, number | Uint8Array>([
    [1, 2], // EC2 key type
    [3, -7], // ES256
    [-1, 1], // P-256
    [-2, Buffer.from(x, "base64url")],
    [-3, Buffer.from(y, "base64url")],
  ]));
  const credential = { id, rawId: id, type: "public-key" as const, clientExtensionResults: {} };
  let counter = 0;

  return {
    id,
    register(challenge: string, origin: string, rpId: string): RegistrationResponseJSON {
      const idLength = Buffer.alloc(2);
      idLength.writeUInt16BE(credentialId.length);
      const authData = Buffer.concat([
        authenticatorData(rpId, USER_PRESENT | USER_VERIFIED | ATTESTED_CREDENTIAL_DATA, 0),
        Buffer.alloc(16), // AAGUID for none attestation
        idLength,
        credentialId,
        coseKey,
      ]);
      const attestation = isoCBOR.encode(new Map<string, string | Map<never, never> | Uint8Array>([
        ["fmt", "none"],
        ["attStmt", new Map<never, never>()],
        ["authData", authData],
      ]));
      return {
        ...credential,
        response: {
          clientDataJSON: clientData("webauthn.create", challenge, origin).toString("base64url"),
          attestationObject: Buffer.from(attestation).toString("base64url"),
          transports: ["internal"],
        },
      };
    },
    authenticate(challenge: string, origin: string, rpId: string): AuthenticationResponseJSON {
      const data = clientData("webauthn.get", challenge, origin);
      const authData = authenticatorData(rpId, USER_PRESENT | USER_VERIFIED, ++counter);
      const signature = sign("sha256", Buffer.concat([
        authData,
        createHash("sha256").update(data).digest(),
      ]), privateKey);
      return {
        ...credential,
        response: {
          clientDataJSON: data.toString("base64url"),
          authenticatorData: authData.toString("base64url"),
          signature: signature.toString("base64url"),
        },
      };
    },
  };
}
