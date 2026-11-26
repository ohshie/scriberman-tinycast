import assert from "node:assert/strict";
import { test } from "node:test";
import { ScribermanAPIError, ScribermanClient } from "../src/api/client";
import { captureChoice, captureDefaults, defaultCaptureOption } from "../src/capture-options";
import { errorMessage } from "../src/error-message";
import { recordingStarted } from "../src/recording-feedback";
import { pauseResumeFailure } from "../src/pause-resume";
import { currentRecording, recordingUpdate, tagsToAdd } from "../src/recording-update";
import { strings } from "../src/strings";
import { credentials, FakeScriberman } from "./fake-scriberman";
import manifest from "../package.json";

function fixture() {
  const server = new FakeScriberman();
  const client = new ScribermanClient({
    fetch: server.fetch,
    now: () => 1_700_000_000_000,
    randomBytes: (size) => Buffer.alloc(size, 1),
    credentials: {
      load: async () => credentials,
      save: async () => assert.fail("Recording must not replace credentials"),
    },
  });
  return { server, client };
}

const session = {
  id: "recording:AA60F181-E882-41FB-B10D-4298ACE3FE36",
  title: "Meeting",
  startedAt: "2026-11-05T18:30:00Z",
  tags: [{ id: "0F3EC97A-D612-4286-9A30-57923A9CAD01", name: "Work" }],
};

const options = {
  microphones: [{ uid: "builtin", name: "Built-in microphone" }, { uid: "usb", name: "USB microphone" }],
  apps: [{ bundleId: "example.browser", name: "Browser" }, { bundleId: "example.meet", name: "Meet" }],
  displays: [{ id: 1, name: "Built-in display" }, { id: 2, name: "External display" }],
  tags: session.tags,
  lastUsedMicrophoneUid: "usb",
  lastUsedAppBundleId: "example.meet",
};

const newTag = { id: "362027A7-2188-4221-9ABB-7253A302A5BF", name: "Planning" };
const assignable = [...session.tags, newTag];

test("recording edits offer only unapplied tags and send one signed patch for title and additions", async () => {
  const { client, server } = fixture();
  assert.deepEqual(tagsToAdd(session, assignable), [newTag]);

  const update = recordingUpdate(session, assignable, {
    title: "  Project planning  ",
    tagIds: [session.tags[0].id, newTag.id, newTag.id],
  });
  assert.equal(typeof update, "object");
  if (typeof update === "string") assert.fail(update);
  const updated = { ...session, title: "Project planning", tags: assignable };
  server.body = Buffer.from(JSON.stringify({ session: updated }));
  assert.deepEqual(await client.updateCurrentRecording(update), { session: updated });
  const [call] = server.calls;
  assert.equal(call.url, "http://127.0.0.1:47615/v1/recordings/current");
  assert.equal(call.request.method, "PATCH");
  assert.equal(call.request.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(Buffer.from(call.request.body!).toString("utf8")), {
    title: "Project planning",
    tagIds: [newTag.id],
  });
  assert.equal(server.calls.length, 1);
});

test("recording edits omit unchanged fields and reject empty submissions", () => {
  assert.deepEqual(recordingUpdate(session, assignable, { title: "Planning" }), { title: "Planning" });
  assert.deepEqual(recordingUpdate(session, assignable, { title: session.title, tagIds: [newTag.id] }), {
    tagIds: [newTag.id],
  });
  assert.equal(recordingUpdate(session, assignable, { title: " Meeting ", tagIds: [session.tags[0].id] }), "noChanges");
  assert.equal(recordingUpdate(session, assignable, { title: "   ", tagIds: [newTag.id] }), "emptyTitle");
});

for (const [status, code, message] of [
  [409, "not_recording", "No recording is in progress."],
  [400, "unknown_tag", "A tag in the request does not exist."],
  [400, "tag_not_assignable", "A tag in the request cannot be assigned to sessions."],
  [400, "too_many_tags", "The request assigns more tags than a session can have."],
] as const) {
  test(`recording update preserves the ${code} refusal from Scriberman`, async () => {
    const { client, server } = fixture();
    server.status = status;
    server.body = Buffer.from(JSON.stringify({ code, message }));
    await assert.rejects(client.updateCurrentRecording({ title: "Planning", tagIds: [newTag.id] }), (error: unknown) => {
      assert.ok(error instanceof ScribermanAPIError);
      assert.equal(error.code, code);
      assert.equal(errorMessage(error), message);
      return true;
    });
    assert.equal(server.calls.length, 1);
  });
}

const suggestion = {
  occurrenceId: "opaque-occurrence-id",
  title: "Calendar meeting",
  start: "2026-11-05T18:30:00Z",
  end: "2026-11-05T19:00:00Z",
};

test("calendar routes fetch signed suggestions and start the selected occurrence", async () => {
  const { client, server } = fixture();
  const suggestions = { suggestions: [suggestion], suggestionsEnabled: true };
  server.body = Buffer.from(JSON.stringify(suggestions));
  const calendar = await client.calendarSuggestions();
  assert.deepEqual(calendar, suggestions);
  assert.equal(server.calls[0].url, "http://127.0.0.1:47615/v1/calendar/suggestions");
  assert.equal(server.calls[0].request.method, "GET");
  assert.equal(server.calls[0].request.body, undefined);

  const started = {
    session: { ...session, title: suggestion.title },
    capture: { microphoneUid: null, appBundleId: null, displayId: null },
  };
  server.body = Buffer.from(JSON.stringify(started));
  assert.deepEqual(await client.startFromCalendar(calendar.suggestions[0].occurrenceId), started);
  const call = server.calls[1];
  assert.equal(call.url, "http://127.0.0.1:47615/v1/recordings/from-calendar");
  assert.equal(call.request.method, "POST");
  assert.equal(call.request.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(Buffer.from(call.request.body!).toString("utf8")), { occurrenceId: suggestion.occurrenceId });
});

test("empty calendar responses retain whether suggestions are enabled", async () => {
  const { client, server } = fixture();
  for (const suggestionsEnabled of [false, true]) {
    const response = { suggestions: [], suggestionsEnabled };
    server.body = Buffer.from(JSON.stringify(response));
    assert.deepEqual(await client.calendarSuggestions(), response);
  }
});

for (const [code, message] of [
  ["event_unavailable", "This calendar event is no longer available as a suggestion."],
  ["already_recording", "A recording is already in progress."],
] as const) {
  test(`calendar start preserves the ${code} refusal from Scriberman`, async () => {
    const { client, server } = fixture();
    server.status = 409;
    server.body = Buffer.from(JSON.stringify({ code, message }));
    await assert.rejects(client.startFromCalendar(suggestion.occurrenceId), (error: unknown) => {
      assert.ok(error instanceof ScribermanAPIError);
      assert.equal(error.code, code);
      assert.equal(errorMessage(error), message);
      return true;
    });
    assert.equal(server.calls.length, 1);
  });
}

test("capture options loads signed choices and start sends the selected sources and tags", async () => {
  const { client, server } = fixture();
  server.body = Buffer.from(JSON.stringify(options));
  const loaded = await client.captureOptions();
  assert.deepEqual(loaded, options);
  assert.equal(server.calls[0].url, "http://127.0.0.1:47615/v1/capture-options");
  assert.equal(server.calls[0].request.method, "GET");
  assert.equal(server.calls[0].request.body, undefined);

  const capture = { microphoneUid: "usb", appBundleId: "example.meet", displayId: 2 };
  server.body = Buffer.from(JSON.stringify({ session, capture }));
  const choice = captureChoice({
    ...captureDefaults(loaded),
    title: "  Meeting  ",
    displayId: "2",
    tagIds: [session.tags[0].id],
  }, true, loaded);
  assert.deepEqual(await client.startRecording(choice), { session, capture });
  const call = server.calls[1];
  assert.equal(call.url, "http://127.0.0.1:47615/v1/recordings");
  assert.equal(call.request.method, "POST");
  assert.equal(call.request.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(Buffer.from(call.request.body!).toString("utf8")), {
    title: "Meeting",
    microphoneUid: "usb",
    appBundleId: "example.meet",
    screen: true,
    displayId: 2,
    tagIds: [session.tags[0].id],
  });
});

test("unavailable last-used sources and a blank form send an empty JSON object", async () => {
  const { client, server } = fixture();
  const staleOptions = { ...options, lastUsedMicrophoneUid: "missing", lastUsedAppBundleId: "example.closed" };
  const defaults = captureDefaults(staleOptions);
  assert.deepEqual(defaults, { microphone: defaultCaptureOption, app: defaultCaptureOption });
  const choice = captureChoice({ ...defaults, title: "  ", displayId: "2", tagIds: [] }, false, staleOptions);
  await client.startRecording(choice);
  assert.equal(Buffer.from(server.calls[0].request.body!).toString("utf8"), "{}");
});

test("screen capture uses a listed display or stays off when no displays are available", () => {
  assert.deepEqual(captureChoice({}, true, options), { screen: true, displayId: 1 });
  assert.deepEqual(captureChoice({ displayId: "2" }, true, { ...options, displays: [] }), {});
});

for (const [code, message] of [
  ["unknown_tag", "A tag in the request does not exist."],
  ["tag_not_assignable", "A tag in the request cannot be assigned to sessions."],
  ["too_many_tags", "The request assigns more tags than a session can have."],
] as const) {
  test(`start preserves the ${code} refusal from Scriberman`, async () => {
    const { client, server } = fixture();
    server.status = 400;
    server.body = Buffer.from(JSON.stringify({ code, message }));
    await assert.rejects(client.startRecording({ tagIds: [session.tags[0].id] }), (error: unknown) => {
      assert.ok(error instanceof ScribermanAPIError);
      assert.equal(error.code, code);
      assert.equal(errorMessage(error), message);
      return true;
    });
    assert.equal(server.calls.length, 1);
  });
}

test("status reads the signed recording state and idle nulls", async () => {
  const { client, server } = fixture();
  const idle = { state: "idle", session: null, capture: null };
  server.body = Buffer.from(JSON.stringify(idle));
  assert.deepEqual(await client.status(), idle);
  assert.equal(server.calls[0].url, "http://127.0.0.1:47615/v1/status");
  assert.equal(server.calls[0].request.method, "GET");
  assert.equal(server.calls[0].request.body, undefined);
});

for (const [label, capture, title, message] of [
  ["all sources", { microphoneUid: "mic", appBundleId: "example.app", displayId: 1 },
    strings.recording.started, "Microphone, App audio, Screen"],
  ["microphone only", { microphoneUid: "mic", appBundleId: null, displayId: null },
    strings.recording.microphoneOnly, "Microphone"],
  ["default microphone only", { microphoneUid: null, appBundleId: null, displayId: null },
    strings.recording.microphoneOnly, "Default microphone"],
  ["default microphone and screen", { microphoneUid: null, appBundleId: null, displayId: 1 },
    strings.recording.started, "Default microphone, Screen"],
  ["microphone and app audio", { microphoneUid: "mic", appBundleId: "example.app", displayId: null },
    strings.recording.started, "Microphone, App audio"],
] as const) {
  test(`quick start sends an empty signed POST and reports ${label}`, async () => {
    const { client, server } = fixture();
    server.body = Buffer.from(JSON.stringify({ session, capture }));
    const started = await client.quickStart();
    assert.deepEqual(started, { session, capture });
    assert.deepEqual(recordingStarted(started.capture), { title, message });
    assert.equal(server.calls[0].url, "http://127.0.0.1:47615/v1/recordings/quick-start");
    assert.equal(server.calls[0].request.method, "POST");
    assert.equal(server.calls[0].request.body, undefined);
  });
}

test("stop sends an empty signed POST and returns the stopped session", async () => {
  const { client, server } = fixture();
  server.body = Buffer.from(JSON.stringify({ session }));
  assert.deepEqual(await client.stopRecording(), { session });
  assert.equal(server.calls[0].url, "http://127.0.0.1:47615/v1/recordings/stop");
  assert.equal(server.calls[0].request.method, "POST");
  assert.equal(server.calls[0].request.body, undefined);
});

for (const [status, code, message] of [
  [409, "already_recording", "A recording is already in progress."],
  [409, "not_recording", "No recording is in progress."],
  [409, "models_missing", "The transcription models are not installed."],
  [409, "workspace_unavailable", "The Scriberman workspace folder is not set up or cannot be accessed."],
  [409, "permission_missing", "A required macOS permission for the microphone or screen and audio capture is not granted."],
  [500, "capture_failed", "Recording could not start for another reason."],
] as const) {
  test(`recording refusal ${code} preserves Scriberman's message`, async () => {
    const { client, server } = fixture();
    server.status = status;
    server.body = Buffer.from(JSON.stringify({ code, message }));
    const request = code === "not_recording" ? client.stopRecording() : client.quickStart();
    await assert.rejects(request, (error: unknown) => {
      assert.ok(error instanceof ScribermanAPIError);
      assert.equal(error.status, status);
      assert.equal(error.code, code);
      assert.equal(errorMessage(error), message);
      return true;
    });
    assert.equal(server.calls.length, 1);
  });
}

for (const [label, target] of [["pause", "pause"], ["resume", "resume"]] as const) {
  test(`${label} sends an empty signed POST and returns the session`, async () => {
    const { client, server } = fixture();
    server.body = Buffer.from(JSON.stringify({ session }));
    const request = label === "pause" ? client.pauseRecording() : client.resumeRecording();
    assert.deepEqual(await request, { session });
    assert.equal(server.calls[0].url, `http://127.0.0.1:47615/v1/recordings/${target}`);
    assert.equal(server.calls[0].request.method, "POST");
    assert.equal(server.calls[0].request.body, undefined);
    assert.equal(server.calls.length, 1);
  });

  test(`${label} shows the existing no-recording copy for not_recording`, async () => {
    const { client, server } = fixture();
    server.status = 409;
    server.body = Buffer.from(JSON.stringify({ code: "not_recording", message: "Server text" }));
    const request = label === "pause" ? client.pauseRecording() : client.resumeRecording();
    await assert.rejects(request, (error: unknown) => {
      assert.equal(pauseResumeFailure(error), strings.recording.noRecording);
      return true;
    });
  });
}

test("resume_failed shows Scriberman's message as is", async () => {
  const { client, server } = fixture();
  server.status = 500;
  server.body = Buffer.from(JSON.stringify({ code: "resume_failed", message: "Recording could not be resumed." }));
  await assert.rejects(client.resumeRecording(), (error: unknown) => {
    assert.ok(error instanceof ScribermanAPIError);
    assert.equal(error.status, 500);
    assert.equal(error.code, "resume_failed");
    assert.equal(pauseResumeFailure(error), "Recording could not be resumed.");
    return true;
  });
});

test("pause and resume use the maintainer's copy", () => {
  assert.deepEqual(strings.commands["pause-recording"], {
    title: "Pause recording",
    description: "Pause the current recording.",
  });
  assert.deepEqual(strings.commands["resume-recording"], {
    title: "Resume recording",
    description: "Resume the paused recording.",
  });
  assert.equal(strings.recording.pausing, "Pausing recording");
  assert.equal(strings.recording.paused, "Recording paused");
  assert.equal(strings.recording.resuming, "Resuming recording");
  assert.equal(strings.recording.resumed, "Recording resumed");
  for (const name of ["pause-recording", "resume-recording"]) {
    const command = manifest.commands.find((entry) => entry.name === name);
    assert.deepEqual(command, { name, ...strings.commands[name as "pause-recording"], mode: "no-view" });
  }
});

test("status accepts paused, and rename or tag edits a paused recording", async () => {
  const { client, server } = fixture();
  const paused = { state: "paused", session, capture: { microphoneUid: null, appBundleId: null, displayId: null } };
  server.body = Buffer.from(JSON.stringify(paused));
  const status = await client.status();
  assert.deepEqual(status, paused);
  assert.deepEqual(currentRecording(status), session);
  assert.equal(currentRecording({ ...paused, state: "recording" }), session);
  for (const state of ["idle", "starting", "stopping"] as const) {
    assert.equal(currentRecording({ ...paused, state }), null);
  }
  assert.equal(currentRecording({ state: "paused", session: null, capture: null }), null);
});
