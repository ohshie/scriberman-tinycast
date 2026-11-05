import assert from "node:assert/strict";
import { test } from "node:test";
import { InvalidResponseError, ResponseSignatureError, ScribermanAPIError, ScribermanClient, TransportError } from "../src/api/client";
import { credentials, FakeScriberman } from "./fake-scriberman";

function fixture(port?: string | number) {
  const server = new FakeScriberman();
  let time = 1_700_000_000_999;
  let stored: typeof credentials | undefined = { ...credentials };
  let saves = 0;
  let nextNonce = 0;
  const client = new ScribermanClient({
    fetch: server.fetch,
    now: () => time,
    randomBytes: (size) => Buffer.alloc(size, ++nextNonce),
    credentials: {
      load: async () => stored,
      save: async (value) => { saves++; stored = value; },
    },
    port,
  });
  return { server, client, advance: (ms: number) => { time += ms; },
    stored: () => stored, saves: () => saves,
    setCredentials: (value: typeof credentials | undefined) => { stored = value; } };
}

for (const [label, target, body] of [
  ["empty body", "/v1/status", undefined],
  ["JSON body", "/v1/recordings/start", Buffer.from('{"title":"Reunión ☀"}')],
  ["binary body", "/v1/imports", Buffer.from([0, 255, 128, 13, 10, 0])],
  ["query string", "/v1/sessions?q=hello%20world&limit=50&offset=0", undefined],
  ["percent-encoded target", "/v1/sessions/recording%3Aabc", undefined],
] as const) {
  test(`signs exact bytes for ${label} and accepts a verified response`, async () => {
    const { server, client } = fixture();
    assert.deepEqual(await client.request({ method: body ? "POST" : "GET", target, body }), { accepted: true });
    const { url, request } = server.calls[0];
    assert.equal(url, `http://127.0.0.1:47615${target}`);
    assert.equal(Object.keys(request.headers).length, 5);
    assert.equal(request.headers["X-Scriberman-Timestamp"], "1700000000");
    assert.equal(request.headers.Host, undefined);
    assert.equal(request.headers.Origin, undefined);
    assert.deepEqual(request.body, body);
  });
}

test("honors the port preference and generates a new nonce for each request", async () => {
  const { server, client } = fixture("50123");
  await client.request({ method: "GET", target: "/v1/status" });
  await client.request({ method: "GET", target: "/v1/status" });
  assert.equal(server.calls[0].url, "http://127.0.0.1:50123/v1/status");
  assert.notEqual(server.calls[0].request.headers["X-Scriberman-Nonce"], server.calls[1].request.headers["X-Scriberman-Nonce"]);
});

for (const signature of ["missing", "wrong", "uppercase"] as const) {
  for (const status of [200, 401]) {
    test(`rejects ${signature} response signature on HTTP ${status}, preserving credentials`, async () => {
      const f = fixture();
      f.server.status = status;
      f.server.signature = signature;
      f.server.body = Buffer.from('{"code":"unauthorized","message":"Pairing removed"}');
      await assert.rejects(f.client.request({ method: "GET", target: "/v1/status" }), (error: unknown) => {
        assert.ok(error instanceof ResponseSignatureError);
        assert.equal(error.status, status);
        assert.deepEqual(error.reportedError, { code: "unauthorized", message: "Pairing removed" });
        return true;
      });
      assert.deepEqual(f.stored(), credentials);
      assert.equal(f.saves(), 0);
      assert.equal(f.server.calls.length, 1);
    });
  }
}

for (const field of ["status", "body"] as const) {
  test(`rejects a response whose ${field} changed after signing`, async () => {
    const { server, client } = fixture();
    server.afterSign = () => {
      if (field === "status") server.status = 201;
      else server.body = Buffer.from('{"accepted":false}');
    };
    await assert.rejects(client.request({ method: "GET", target: "/v1/status" }), ResponseSignatureError);
  });
}

for (const code of ["unauthorized", "bad_signature", "stale_timestamp", "replayed_nonce", "forbidden_caller", "invalid_request", "future_error"]) {
  test(`preserves signed API error ${code} and message`, async () => {
    const f = fixture();
    f.server.status = 403;
    f.server.body = Buffer.from(JSON.stringify({ code, message: "Exact server message" }));
    await assert.rejects(f.client.request({ method: "PATCH", target: "/v1/recordings/current", body: Buffer.from('{}') }), (error: unknown) => {
      assert.ok(error instanceof ScribermanAPIError);
      assert.equal(error.code, code);
      assert.equal(error.message, "Exact server message");
      assert.equal(error.status, 403);
      return true;
    });
    assert.deepEqual(f.stored(), credentials);
    assert.equal(f.saves(), 0);
  });
}

test("checks a signature before rejecting malformed JSON", async () => {
  const { server, client } = fixture();
  server.body = Buffer.from("not JSON");
  server.signature = "missing";
  await assert.rejects(client.request({ method: "GET", target: "/v1/status" }), ResponseSignatureError);
  server.signature = "valid";
  await assert.rejects(client.request({ method: "GET", target: "/v1/status" }), InvalidResponseError);
  server.status = 500;
  server.body = Buffer.from('{}');
  await assert.rejects(client.request({ method: "GET", target: "/v1/status" }), InvalidResponseError);
});

test("wraps Tinycast's plain transport Error with elapsed time and does not retry", async () => {
  const f = fixture();
  const cause = new Error("The request timed out.");
  f.server.transportError = cause;
  f.server.onFetch = () => f.advance(60_000);
  await assert.rejects(f.client.request({ method: "GET", target: "/v1/status" }), (error: unknown) => {
    assert.ok(error instanceof TransportError);
    assert.equal(error.cause, cause);
    assert.equal(error.message, cause.message);
    assert.equal(error.elapsedMs, 60_000);
    assert.equal("code" in cause, false);
    return true;
  });
  assert.equal(f.server.calls.length, 1);
});

test("reports response body read failures as transport failures", async () => {
  const { server, client } = fixture();
  server.bodyError = new Error("connection closed");
  await assert.rejects(client.request({ method: "GET", target: "/v1/status" }), TransportError);
});

test("rejects corrupt secrets before sending", async () => {
  const f = fixture();
  for (const secret of ["ff", "ZZ".repeat(32), "AF".repeat(32)]) {
    f.setCredentials({ ...credentials, secret });
    await assert.rejects(f.client.request({ method: "GET", target: "/v1/status" }), /Invalid pairing secret/);
  }
  assert.equal(f.server.calls.length, 0);
});

test("refuses targets fetch would normalize or interpret outside the API", async () => {
  const { server, client } = fixture();
  for (const target of ["https://example.com", "//example.com/v1/status", "/v1/../status", "/v1/%2e%2e/status", "/v1/status#fragment", "/v1/a b", "/v1/\\status"]) {
    await assert.rejects(client.request({ method: "GET", target }), /Invalid Scriberman request target/);
  }
  assert.equal(server.calls.length, 0);
});

test("sets content type and percent-encoded file name without altering binary bytes", async () => {
  const { server, client } = fixture();
  const body = Buffer.from([0, 128, 255]);
  await client.request({ method: "POST", target: "/v1/imports", body, contentType: "application/octet-stream", fileName: "Reunión 1.wav" });
  assert.equal(server.calls[0].request.headers["X-Scriberman-File-Name"], "Reuni%C3%B3n%201.wav");
  assert.equal(server.calls[0].request.headers["Content-Type"], "application/octet-stream");
  assert.deepEqual(server.calls[0].request.body, body);
});

for (const port of ["", "47615/path", "0", "65536", "1.5", "NaN", " 47615"]) {
  test(`rejects invalid port ${JSON.stringify(port)}`, () => assert.throws(() => fixture(port), /Invalid Scriberman API port/));
}
