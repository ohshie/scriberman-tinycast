import assert from "node:assert/strict";
import { test } from "node:test";
import { Credentials, Fetch, FetchResponse, InvalidResponseError, PairingExpiredError, PairingState, ResponseSignatureError, ScribermanAPIError, ScribermanClient, TransportError } from "../src/api/client";
import { errorMessage } from "../src/error-message";
import { strings } from "../src/strings";
import { credentials, FakeScriberman } from "./fake-scriberman";

interface PairStep {
  status?: number;
  body?: unknown;
  rawBody?: string;
  elapsedMs?: number;
  transportError?: Error;
  readError?: Error;
  wait?: () => Promise<void>;
}

function fixture(
  steps: PairStep[],
  initial?: Credentials,
  preparePairedConnection?: (baseURL: string) => Promise<void>,
) {
  const signedServer = new FakeScriberman();
  const states: PairingState[] = [];
  const sleeps: number[] = [];
  const order: string[] = [];
  const saved: Credentials[] = [];
  let stored = initial;
  let time = 1_700_000_000_000;
  let pairs = 0;
  let saveFailure: Error | undefined;
  const fetch: Fetch = async (url, request) => {
    if (new URL(url).pathname !== "/v1/pair") {
      order.push("signed request");
      return signedServer.fetch(url, request);
    }
    order.push("pair");
    assert.equal(url, "http://127.0.0.1:50123/v1/pair");
    assert.equal(request.method, "POST");
    assert.deepEqual(request.headers, { "Content-Type": "application/json" });
    assert.equal(Buffer.from(request.body!).toString("utf8"), JSON.stringify({ name: strings.clientName }));
    const step = steps[pairs++];
    assert.ok(step, "Unexpected additional pairing request");
    await step.wait?.();
    time += step.elapsedMs ?? 0;
    if (step.transportError) throw step.transportError;
    return {
      status: step.status ?? 200,
      headers: { get: () => null },
      arrayBuffer: async () => {
        if (step.readError) throw step.readError;
        const body = step.body === undefined ? credentials : step.body;
        return Uint8Array.from(Buffer.from(step.rawBody ?? JSON.stringify(body))).buffer;
      },
    } satisfies FetchResponse;
  };
  const client = new ScribermanClient({
    port: 50123,
    preparePairedConnection,
    fetch,
    now: () => time,
    randomBytes: (size) => Buffer.alloc(size, 1),
    credentials: {
      load: async () => stored,
      save: async (value) => {
        if (saveFailure) throw saveFailure;
        order.push("save");
        saved.push(value);
        stored = value;
      },
    },
    sleep: async (ms) => { sleeps.push(ms); time += ms; },
    onPairingState: (state) => states.push(state),
  });
  return { client, signedServer, states, sleeps, order, saved,
    pairs: () => pairs, stored: () => stored,
    failSave: (error: Error) => { saveFailure = error; } };
}

const timeout = (elapsedMs = 60_000, message = "Network failure"): PairStep => ({ elapsedMs, transportError: new Error(message) });
const busy: PairStep = { status: 409, body: { code: "pairing_busy", message: "Another pairing is waiting" } };
const oldCredentials = { clientId: "old-client", secret: "ff".repeat(32) };

test("first request pairs, persists credentials, then signs and sends the original request", async () => {
  const f = fixture([{}], undefined, async () => assert.fail("First-use pairing must not launch the app"));
  const body = Buffer.from('{"title":"Meeting"}');
  assert.deepEqual(await f.client.request({ method: "POST", target: "/v1/recordings/start", body }), { accepted: true });
  assert.deepEqual(f.order, ["pair", "save", "signed request"]);
  assert.deepEqual(f.saved, [credentials]);
  assert.deepEqual(f.states, ["waiting", "paired"]);
  assert.deepEqual(f.signedServer.calls[0].request.body, body);
  assert.equal(f.pairs(), 1);
});

test("paired commands share startup preparation before sending signed requests", async () => {
  let ready!: () => void;
  let preparing!: () => void;
  const readyToSend = new Promise<void>((resolve) => { ready = resolve; });
  const startedPreparing = new Promise<void>((resolve) => { preparing = resolve; });
  let preparations = 0;
  const f = fixture([], credentials, async (baseURL) => {
    assert.equal(baseURL, "http://127.0.0.1:50123");
    preparations++;
    preparing();
    await readyToSend;
  });
  const start = f.client.request({ method: "POST", target: "/v1/recordings/quick-start" });
  const status = f.client.request({ method: "GET", target: "/v1/status" });
  await startedPreparing;
  assert.equal(f.signedServer.calls.length, 0);
  ready();
  await Promise.all([start, status]);
  assert.equal(preparations, 1);
  assert.equal(f.pairs(), 0);
  assert.equal(f.signedServer.calls.filter(({ request }) => request.method === "POST").length, 1);
});

test("existing credentials bypass automatic pairing", async () => {
  const f = fixture([], credentials);
  await f.client.request({ method: "GET", target: "/v1/status" });
  assert.equal(f.pairs(), 0);
  assert.deepEqual(f.saved, []);
});

for (const elapsed of [55_000, 60_000]) {
  test(`a plain transport error at ${elapsed}ms retries pairing exactly once`, async () => {
    const f = fixture([timeout(elapsed), {}]);
    assert.deepEqual(await f.client.pair(), credentials);
    assert.equal(f.pairs(), 2);
    assert.deepEqual(f.states, ["waiting", "retrying", "paired"]);
    assert.deepEqual(f.sleeps, []);
    assert.deepEqual(f.saved, [credentials]);
  });
}

for (const elapsed of [0, 54_999]) {
  test(`a fast transport error at ${elapsed}ms is not retried even if its message says timeout`, async () => {
    const f = fixture([timeout(elapsed, "The request timed out.")], oldCredentials);
    await assert.rejects(f.client.pair(), (error: unknown) => {
      assert.ok(error instanceof TransportError);
      assert.equal(error.elapsedMs, elapsed);
      assert.equal(error.status, undefined);
      assert.equal(errorMessage(error), `${strings.connection.noResponse}\n\nThe request timed out.`);
      assert.ok(error.cause instanceof Error);
      assert.equal("code" in error.cause, false);
      return true;
    });
    assert.equal(f.pairs(), 1);
    assert.deepEqual(f.stored(), oldCredentials);
    assert.deepEqual(f.saved, []);
  });
}

test("a second timeout is expired and retains old credentials", async () => {
  const f = fixture([timeout(), timeout()], oldCredentials);
  await assert.rejects(f.client.pair(), (error: unknown) => {
    assert.ok(error instanceof PairingExpiredError);
    assert.equal(error.code, "pairing_expired");
    assert.equal(errorMessage(error), strings.pairingExpired);
    return true;
  });
  assert.equal(f.pairs(), 2);
  assert.deepEqual(f.saved, []);
  assert.deepEqual(f.stored(), oldCredentials);
});

test("a fast failure on the second attempt stays a transport failure", async () => {
  const f = fixture([timeout(), timeout(1)]);
  await assert.rejects(f.client.pair(), TransportError);
  assert.equal(f.pairs(), 2);
});

test("pairing_busy outside a timeout retry is reported without retries", async () => {
  const f = fixture([busy]);
  await assert.rejects(f.client.pair(), (error: unknown) => {
    assert.ok(error instanceof ScribermanAPIError);
    assert.equal(error.code, "pairing_busy");
    return true;
  });
  assert.equal(f.pairs(), 1);
  assert.deepEqual(f.sleeps, []);
});

test("pairing_busy during a timeout retry allows three retries one second apart", async () => {
  const f = fixture([timeout(), busy, busy, busy, {}]);
  await f.client.pair();
  assert.equal(f.pairs(), 5);
  assert.deepEqual(f.sleeps, [1_000, 1_000, 1_000]);
  assert.deepEqual(f.saved, [credentials]);
});

test("a fourth pairing_busy during a retry is reported and preserves credentials", async () => {
  const f = fixture([timeout(), busy, busy, busy, busy], oldCredentials);
  await assert.rejects(f.client.pair(), (error: unknown) => {
    assert.ok(error instanceof ScribermanAPIError);
    assert.equal(error.code, "pairing_busy");
    return true;
  });
  assert.equal(f.pairs(), 5);
  assert.deepEqual(f.sleeps, [1_000, 1_000, 1_000]);
  assert.deepEqual(f.stored(), oldCredentials);
});

test("busy retries do not replenish the timeout retry allowance", async () => {
  const f = fixture([timeout(), busy, timeout()]);
  await assert.rejects(f.client.pair(), PairingExpiredError);
  assert.equal(f.pairs(), 3);
  assert.deepEqual(f.sleeps, [1_000]);
});

for (const [status, code] of [[403, "pairing_denied"], [408, "pairing_expired"], [403, "forbidden_caller"]] as const) {
  test(`reports ${code} separately and does not retry an HTTP response even after 60 seconds`, async () => {
    const message = `Server message: ${code}`;
    const f = fixture([{ status, body: { code, message }, elapsedMs: 60_000 }], oldCredentials);
    await assert.rejects(f.client.pair(), (error: unknown) => {
      assert.ok(error instanceof ScribermanAPIError);
      assert.equal(error.status, status);
      assert.equal(error.code, code);
      assert.equal(error.message, message);
      const expected = code === "forbidden_caller" ? `${message}\n\n${strings.connection.forbiddenCaller}` : message;
      assert.equal(errorMessage(error), expected);
      return true;
    });
    assert.equal(f.pairs(), 1);
    assert.deepEqual(f.stored(), oldCredentials);
  });
}

test("a body read failure after an HTTP response is not a pairing timeout", async () => {
  const f = fixture([{ elapsedMs: 60_000, readError: new Error("connection closed") }], oldCredentials);
  await assert.rejects(f.client.pair(), (error: unknown) => {
    assert.ok(error instanceof TransportError);
    assert.equal(error.status, 200);
    return true;
  });
  assert.equal(f.pairs(), 1);
  assert.deepEqual(f.saved, []);
});

for (const step of [
  { rawBody: "not JSON" },
  { body: null },
  { body: {} },
  { body: { clientId: "", secret: credentials.secret } },
  { body: { clientId: "  ", secret: credentials.secret } },
  { body: { clientId: 123, secret: credentials.secret } },
  { body: { clientId: "new", secret: "aa" } },
  { body: { clientId: "new", secret: "FF".repeat(32) } },
  { status: 500, rawBody: "not JSON" },
] satisfies PairStep[]) {
  test(`invalid pair response ${JSON.stringify(step)} never replaces credentials`, async () => {
    const f = fixture([step], oldCredentials);
    await assert.rejects(f.client.pair(), InvalidResponseError);
    assert.deepEqual(f.stored(), oldCredentials);
    assert.deepEqual(f.saved, []);
  });
}

test("explicit pairing keeps old credentials while approval is pending, then replaces them", async () => {
  let approve!: () => void;
  const approval = new Promise<void>((resolve) => { approve = resolve; });
  const f = fixture([{ wait: () => approval }], oldCredentials);
  const pairing = f.client.pair();
  assert.deepEqual(f.stored(), oldCredentials);
  assert.deepEqual(f.saved, []);
  approve();
  assert.deepEqual(await pairing, credentials);
  assert.deepEqual(f.stored(), credentials);
  assert.deepEqual(f.saved, [credentials]);
});

test("concurrent first requests share one pairing", async () => {
  const f = fixture([{}]);
  await Promise.all([
    f.client.request({ method: "GET", target: "/v1/status" }),
    f.client.request({ method: "GET", target: "/v1/status" }),
  ]);
  assert.equal(f.pairs(), 1);
  assert.deepEqual(f.saved, [credentials]);
  assert.equal(f.signedServer.calls.length, 2);
});

test("concurrent explicit pairing calls share a request and allow a later deliberate re-pair", async () => {
  const f = fixture([{}, {}]);
  const first = f.client.pair();
  assert.equal(f.client.pair(), first);
  await first;
  await f.client.pair();
  assert.equal(f.pairs(), 2);
  assert.equal(f.saved.length, 2);
});

test("failed pairing sends no original request and allows another explicit attempt", async () => {
  const f = fixture([{ status: 403, body: { code: "pairing_denied", message: "Denied" } }, {}]);
  await assert.rejects(f.client.request({ method: "POST", target: "/v1/recordings/start" }), ScribermanAPIError);
  assert.equal(f.signedServer.calls.length, 0);
  assert.deepEqual(f.saved, []);
  await f.client.pair();
  assert.equal(f.pairs(), 2);
});

test("storage failures do not trigger pairing retries or send the original request", async () => {
  const f = fixture([{}]);
  const failure = new Error("Storage unavailable");
  f.failSave(failure);
  await assert.rejects(f.client.request({ method: "GET", target: "/v1/status" }), (error: unknown) => error === failure);
  assert.equal(f.pairs(), 1);
  assert.equal(f.signedServer.calls.length, 0);
  assert.deepEqual(f.saved, []);
  assert.deepEqual(f.states, ["waiting"]);
});

test("a failed credential write during explicit pairing retains the old pairing", async () => {
  const f = fixture([{}], oldCredentials);
  const failure = new Error("Storage unavailable");
  f.failSave(failure);
  await assert.rejects(f.client.pair(), (error: unknown) => error === failure);
  assert.deepEqual(f.stored(), oldCredentials);
  assert.deepEqual(f.saved, []);
  assert.deepEqual(f.states, ["waiting"]);
  assert.equal(f.pairs(), 1);
});

for (const signature of ["valid", "missing", "wrong"] as const) {
  test(`${signature} unauthorized response keeps credentials and reports manual re-pairing`, async () => {
    const f = fixture([], credentials);
    f.signedServer.status = 401;
    f.signedServer.signature = signature;
    f.signedServer.body = Buffer.from('{"code":"unauthorized","message":"Pairing is no longer accepted"}');
    await assert.rejects(f.client.request({ method: "GET", target: "/v1/status" }), (error: unknown) => {
      assert.ok(error instanceof (signature === "valid" ? ScribermanAPIError : ResponseSignatureError));
      const message = errorMessage(error);
      assert.ok(message.includes("Pairing is no longer accepted"));
      assert.ok(message.includes(strings.pairAgain));
      return true;
    });
    assert.deepEqual(f.stored(), credentials);
    assert.deepEqual(f.saved, []);
    assert.equal(f.pairs(), 0);
    assert.equal(f.signedServer.calls.length, 1);
  });
}
