import { isIP } from "node:net";

export function canonicalIpAddress(input: string | undefined): string | undefined {
  const address = input?.split("%", 1)[0] ?? "";
  const version = isIP(address);
  if (version === 4) return address;
  if (version !== 6) return undefined;

  const canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1);
  const mappedV4 = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/u.exec(canonical);
  if (!mappedV4) return canonical;

  const prefix = Number.parseInt(mappedV4[1]!, 16);
  const suffix = Number.parseInt(mappedV4[2]!, 16);
  return [prefix >> 8, prefix & 255, suffix >> 8, suffix & 255].join(".");
}
