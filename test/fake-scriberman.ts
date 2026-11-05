import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { Credentials, Fetch, FetchRequest } from "../src/api/client";

export const credentials: Credentials = { clientId: "client-123", secret: "01".repeat(32) };

function hash(body: Uint8Array): string {
  return createHash("sha256").update(body).digest("hex");
}

// Independent server implementation: do not import the client's signing helpers.
function mac(fields: string[]): string {
  return createHmac("sha256", Buffer.from(credentials.secret, "hex")).update(fields.join("\n")).digest("hex");
}

export class FakeScriberman {
  calls: { url: string; request: FetchRequest }[] = [];
  body = Buffer.from('{"accepted":true}');
  status = 200;
  signature: "valid" | "missing" | "wrong" | "uppercase" = "valid";
  transportError?: Error;
  bodyError?: Error;
  afterSign?: () => void;
  onFetch?: () => void;

  fetch: Fetch = async (url, request) => {
    this.calls.push({ url, request });
    this.onFetch?.();
    if (this.transportError) throw this.transportError;
    const parsed = new URL(url);
    const h = request.headers;
    assert.equal(h["X-Scriberman-Client"], credentials.clientId);
    assert.match(h["X-Scriberman-Timestamp"], /^[0-9]+$/);
    assert.match(h["X-Scriberman-Nonce"], /^[0-9a-f]{32}$/);
    assert.equal(h["X-Scriberman-Body-SHA256"], hash(request.body ?? Buffer.alloc(0)));
    assert.equal(h["X-Scriberman-Signature"], mac([
      request.method, parsed.pathname + parsed.search, h["X-Scriberman-Timestamp"],
      h["X-Scriberman-Nonce"], h["X-Scriberman-Body-SHA256"],
    ]));
    const signed = mac([h["X-Scriberman-Nonce"], String(this.status), hash(this.body)]);
    this.afterSign?.();
    return {
      status: this.status,
      headers: { get: (name) => {
        assert.equal(name.toLowerCase(), "x-scriberman-signature");
        switch (this.signature) {
          case "missing": return null;
          case "wrong": return "0".repeat(64);
          case "uppercase": return signed.toUpperCase();
          default: return signed;
        }
      } },
      arrayBuffer: async () => {
        if (this.bodyError) throw this.bodyError;
        return Uint8Array.from(this.body).buffer;
      },
    };
  };
}
