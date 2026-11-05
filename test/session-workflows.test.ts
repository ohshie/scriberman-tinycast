import assert from "node:assert/strict";
import { test } from "node:test";
import { ScribermanAPIError, ScribermanClient, TransportError, type SessionDetail } from "../src/api/client";
import { importAudioFile } from "../src/audio-import";
import { pollPromptResult, PromptRunError } from "../src/prompt-run";
import { copyLatestContent, copySessionContent } from "../src/session-copy";
import { strings } from "../src/strings";
import { credentials, FakeScriberman } from "./fake-scriberman";

function fixture() {
  const server = new FakeScriberman();
  let time = 1_700_000_000_000;
  let nonce = 0;
  const now = () => time;
  const advance = (ms: number) => { time += ms; };
  const client = new ScribermanClient({
    fetch: server.fetch,
    now,
    randomBytes: (size) => Buffer.alloc(size, ++nonce),
    credentials: { load: async () => credentials, save: async () => assert.fail("Unexpected pairing write") },
  });
  return { server, client, now, advance };
}

const session: SessionDetail = {
  id: "imported:20B6127F-04E5-4A55-AB24-77AFB03C734F",
  title: "Meeting",
  createdAt: "2026-11-05T14:30:00Z",
  duration: 140.2,
  status: "done",
  tags: [],
  transcript: "Exact transcript\n",
  transformations: [
    { id: "first", promptName: "Summary", modelId: "model", resultText: "First result", createdAt: "2026-11-05T15:00:00Z" },
    { id: "last", promptName: "Actions", modelId: "model", resultText: "Last result", createdAt: "2026-11-05T16:00:00Z" },
  ],
};
const sessionTarget = "/v1/sessions/" + encodeURIComponent(session.id);
const json = (value: unknown) => Buffer.from(JSON.stringify(value));

test("session search signs encoded query, tag and page offset", async () => {
  const { client, server } = fixture();
  server.body = json({ sessions: [session] });
  const tag = "E0CC9C39-0C5D-4344-A4E3-51420C71ED18";
  assert.deepEqual(await client.listSessions({ q: "O'Brien + café & notes", tag, limit: 50, offset: 50 }), { sessions: [session] });
  assert.equal(server.calls[0].url, `http://127.0.0.1:47615/v1/sessions?q=O%27Brien%20%2B%20caf%C3%A9%20%26%20notes&tag=${tag}&limit=50&offset=50`);
  assert.equal(server.calls[0].request.method, "GET");
});

test("session detail, open and reveal use the selected id", async () => {
  const { client, server } = fixture();
  server.body = json(session);
  assert.deepEqual(await client.sessionDetail(session.id), session);
  server.body = json({});
  await client.openSession(session.id);
  await client.revealSession(session.id);
  assert.deepEqual(server.calls.map(({ url, request }) => [new URL(url).pathname, request.method, request.body]), [
    [sessionTarget, "GET", undefined], [sessionTarget + "/open", "POST", undefined], [sessionTarget + "/reveal", "POST", undefined],
  ]);
});

for (const outcome of ["saved", "cancelled", "failed"] as const) {
  test(`export reports ${outcome} from a single signed request`, async () => {
    const { client, server } = fixture();
    server.body = json({ outcome });
    assert.equal(await client.exportSession(session.id), outcome);
    assert.equal(server.calls.length, 1);
    assert.equal(new URL(server.calls[0].url).pathname, sessionTarget + "/export");
    assert.equal(server.calls[0].request.method, "POST");
  });
}

test("export distinguishes a late lost response from a fast connection failure without retrying", async () => {
  for (const elapsed of [54_999, 55_000]) {
    const { client, server, advance } = fixture();
    server.transportError = new Error("Connection lost");
    server.onFetch = () => advance(elapsed);
    if (elapsed >= 55_000) assert.equal(await client.exportSession(session.id), "unknown");
    else await assert.rejects(client.exportSession(session.id), TransportError);
    assert.equal(server.calls.length, 1);
  }
});

test("export preserves a signed no_transcript refusal even after 55 seconds", async () => {
  const { client, server, advance } = fixture();
  server.status = 409;
  server.body = json({ code: "no_transcript", message: strings.clipboard.noTranscript });
  server.onFetch = () => advance(60_000);
  await assert.rejects(client.exportSession(session.id), { code: "no_transcript" });
  assert.equal(server.calls.length, 1);
});

test("latest clipboard commands use the latest route and copy the transcript or the last AI result verbatim", async () => {
  const { client, server } = fixture();
  server.body = json(session);
  const copied: string[] = [];
  const copy = async (text: string) => { copied.push(text); };
  assert.equal(await copyLatestContent(client, "transcript", copy), strings.clipboard.transcriptCopied);
  assert.equal(await copyLatestContent(client, "latestAIResult", copy), strings.clipboard.aiResultCopied);
  assert.deepEqual(copied, ["Exact transcript\n", "Last result"]);
  assert.deepEqual(server.calls.map(({ url }) => new URL(url).pathname), ["/v1/sessions/latest", "/v1/sessions/latest"]);
});

test("clipboard stays unchanged for missing session, transcript or AI result", async () => {
  const { client, server } = fixture();
  const copy = async () => assert.fail("Clipboard should stay unchanged");
  server.status = 404;
  server.body = json({ code: "not_found", message: "Session not found." });
  await assert.rejects(copyLatestContent(client, "transcript", copy), { message: strings.clipboard.noLatestSession });
  server.status = 200;
  server.body = json({ ...session, transcript: null, transformations: [] });
  await assert.rejects(copyLatestContent(client, "transcript", copy), { message: strings.clipboard.noTranscript });
  await assert.rejects(copyLatestContent(client, "latestAIResult", copy), { message: strings.clipboard.noLatestAIResult });
});

test("session AI copy includes each prompt name and result", async () => {
  const copied: string[] = [];
  await copySessionContent(session, "aiResults", async (text) => { copied.push(text); });
  assert.deepEqual(copied, ["Summary\nFirst result\n\nActions\nLast result"]);
});

test("AI requests list prompts, start the selected run and load its result by transformation id", async () => {
  const { client, server, now, advance } = fixture();
  const prompts = [{ id: "prompt", name: "Summary" }];
  server.body = json({ prompts });
  assert.deepEqual(await client.listPrompts(), { prompts });
  server.status = 202;
  server.body = json({ operationId: "run" });
  assert.deepEqual(await client.startTransformation(session.id, "prompt"), { operationId: "run" });
  assert.equal(new URL(server.calls[0].url).pathname, "/v1/prompts");
  assert.equal(new URL(server.calls[1].url).pathname, sessionTarget + "/transformations");
  assert.equal(server.calls[1].request.method, "POST");
  assert.deepEqual(JSON.parse(Buffer.from(server.calls[1].request.body!).toString()), { promptId: "prompt" });
  server.status = 200;
  const waits: number[] = [];
  const wait = async (ms: number) => {
    waits.push(ms);
    advance(ms);
    server.body = json(waits.length === 1 ? { state: "running" } : { state: "succeeded", transformationId: "first" });
  };
  server.onFetch = () => {
    if (new URL(server.calls.at(-1)!.url).pathname === sessionTarget) server.body = json(session);
  };
  const signal = new AbortController().signal;
  assert.deepEqual(await pollPromptResult(client, session.id, "run", signal, { now, wait }), {
    kind: "result", text: "First result",
  });
  assert.deepEqual(waits, [10_000, 10_000]);
  assert.deepEqual(server.calls.slice(2).map(({ url }) => new URL(url).pathname), ["/v1/operations/run", "/v1/operations/run", sessionTarget]);
});

test("AI polling checks six times in one minute and stops on leaving", async () => {
  const { client, server, now, advance } = fixture();
  server.body = json({ state: "running" });
  const controller = new AbortController();
  const startedAt = now();
  assert.deepEqual(await pollPromptResult(client, session.id, "run", controller.signal, {
    now, wait: async (ms) => advance(ms),
  }), { kind: "expired" });
  assert.equal(now() - startedAt, 60_000);
  assert.equal(server.calls.length, 6);
  assert.deepEqual(await pollPromptResult(client, session.id, "run", controller.signal, {
    now, wait: async () => controller.abort(),
  }), { kind: "abandoned" });
  assert.equal(server.calls.length, 6);
});

test("AI polling surfaces the failed operation's code and message", async () => {
  const { client, server, now, advance } = fixture();
  server.body = json({ state: "failed", code: "provider_failed", message: "Provider unavailable." });
  await assert.rejects(pollPromptResult(client, session.id, "run", new AbortController().signal, {
    now, wait: async (ms) => advance(ms),
  }), (error: unknown) => {
    assert.ok(error instanceof PromptRunError);
    assert.equal(error.code, "provider_failed");
    assert.equal(error.message, "Provider unavailable.");
    return true;
  });
});

for (const code of ["ai_not_configured", "no_transcript", "transformation_running"]) {
  test(`AI start reports ${code} immediately`, async () => {
    const { client, server } = fixture();
    server.status = 409;
    server.body = json({ code, message: "Scriberman refusal." });
    await assert.rejects(client.startTransformation(session.id, "prompt"), { code, message: "Scriberman refusal." });
    assert.equal(server.calls.length, 1);
  });
}

test("audio import rejects oversized files before any read or upload", async () => {
  const { client, server } = fixture();
  await assert.rejects(importAudioFile(client, "/tmp/audio.wav", {
    stat: async () => ({ size: 200_000_001, isFile: () => true }),
    readFile: async () => assert.fail("Oversized files must not be read"),
  }), { message: strings.audioImport.fileTooLarge });
  assert.equal(server.calls.length, 0);
});

test("audio import sends raw bytes and round-trips a non-ASCII file name", async () => {
  const { client, server } = fixture();
  server.status = 202;
  server.body = json({ sessionId: session.id });
  const audio = Buffer.from([0, 255, 8, 13]);
  const name = "Reunión #1.wav";
  const path = "/tmp/" + name;
  assert.deepEqual(await importAudioFile(client, path, {
    stat: async () => ({ size: audio.length, isFile: () => true }),
    readFile: async (input) => { assert.equal(input, path); return audio; },
  }), { sessionId: session.id });
  const [{ url, request }] = server.calls;
  assert.equal(new URL(url).pathname, "/v1/imports");
  assert.equal(request.method, "POST");
  assert.equal(request.headers["Content-Type"], "application/octet-stream");
  assert.equal(request.headers["X-Scriberman-File-Name"], "Reuni%C3%B3n%20%231.wav");
  assert.equal(decodeURIComponent(request.headers["X-Scriberman-File-Name"]), name);
  assert.deepEqual(request.body, audio);
});

for (const code of ["not_audio", "invalid_file_name", "insufficient_disk_space", "import_not_recorded", "payload_too_large"]) {
  test(`audio import preserves ${code}`, async () => {
    const { client, server } = fixture();
    server.status = 400;
    server.body = json({ code, message: "Scriberman refusal." });
    await assert.rejects(client.importAudio("sample.wav", new Uint8Array([1])), (error: unknown) => {
      assert.ok(error instanceof ScribermanAPIError);
      assert.equal(error.code, code);
      assert.equal(error.message, "Scriberman refusal.");
      return true;
    });
  });
}
