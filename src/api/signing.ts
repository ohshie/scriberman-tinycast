import { createHash, createHmac } from "crypto";
import { strings } from "../strings";

export const headers = {
  client: "X-Scriberman-Client",
  timestamp: "X-Scriberman-Timestamp",
  nonce: "X-Scriberman-Nonce",
  bodyHash: "X-Scriberman-Body-SHA256",
  signature: "X-Scriberman-Signature",
} as const;

export function decodeSecret(secret: string): Buffer {
  if (!/^[0-9a-f]{64}$/.test(secret)) throw new Error(strings.connection.invalidPairingSecret);
  return Buffer.from(secret, "hex");
}

export function sha256(body: Uint8Array): string {
  return createHash("sha256").update(body).digest("hex");
}

export function signature(secret: Uint8Array, fields: readonly string[]): string {
  return createHmac("sha256", secret).update(fields.join("\n")).digest("hex");
}

// Tinycast implements timingSafeEqual with Buffer.equals; compare every hex byte here.
export function signaturesEqual(actual: string | null, expected: string): boolean {
  if (actual === null || !/^[0-9a-f]{64}$/.test(actual)) return false;
  let difference = 0;
  for (let index = 0; index < 64; index++) {
    difference |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}
