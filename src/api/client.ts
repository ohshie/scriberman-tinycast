import { decodeSecret, headers, sha256, signature, signaturesEqual } from "./signing";
import { strings } from "../strings";

export interface Credentials {
  clientId: string;
  secret: string;
}

export interface CredentialStore {
  load(): Promise<Credentials | undefined>;
  save(credentials: Credentials): Promise<void>;
}

// Only the fetch surface used by Tinycast's bridge is required.
export interface FetchResponse {
  status: number;
  headers: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface FetchRequest {
  method: string;
  headers: Record<string, string>;
  body?: Uint8Array;
  redirect: "error";
}

export type Fetch = (url: string, request: FetchRequest) => Promise<FetchResponse>;
export type PairingState = "waiting" | "retrying" | "paired";

export interface ClientDependencies {
  fetch: Fetch;
  now: () => number;
  randomBytes: (size: number) => Uint8Array;
  credentials: CredentialStore;
  port?: string | number;
  preparePairedConnection?: (baseURL: string) => Promise<void>;
  sleep?: (milliseconds: number) => Promise<void>;
  onPairingState?: (state: PairingState) => void;
}

export class ScribermanAPIError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ScribermanAPIError";
  }
}

export class ResponseSignatureError extends Error {
  constructor(
    public readonly status: number,
    // Untrusted server text is only for reporting, never recovery decisions.
    public readonly reportedError?: { code: string; message: string },
  ) {
    super(strings.connection.invalidResponseSignature);
    this.name = "ResponseSignatureError";
  }
}

export class TransportError extends Error {
  constructor(public readonly elapsedMs: number, cause: unknown, public readonly status?: number) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "TransportError";
  }
}

export class PairingExpiredError extends Error {
  readonly code = "pairing_expired";

  constructor() {
    super(strings.pairingExpired);
    this.name = "PairingExpiredError";
  }
}

export class InvalidResponseError extends Error {
  constructor() {
    super(strings.connection.invalidResponse);
    this.name = "InvalidResponseError";
  }
}

function errorBody(body: Uint8Array): { code: string; message: string } | undefined {
  try {
    const value: unknown = JSON.parse(Buffer.from(body).toString("utf8"));
    if (typeof value === "object" && value !== null && "code" in value && "message" in value &&
        typeof value.code === "string" && typeof value.message === "string") {
      return { code: value.code, message: value.message };
    }
  } catch { /* The signature error still applies to non-JSON responses. */ }
  return undefined;
}

export interface RequestOptions {
  method: "GET" | "POST" | "PATCH";
  target: string;
  body?: Uint8Array;
  contentType?: string;
  fileName?: string;
}

export interface RecordingSession {
  id: string;
  title: string;
  startedAt: string;
  tags: { id: string; name: string }[];
}

export interface CaptureSources {
  // Scriberman records from the system default when it returns no microphone UID.
  microphoneUid: string | null;
  appBundleId: string | null;
  displayId: number | null;
}

export interface RecordingStart {
  session: RecordingSession;
  capture: CaptureSources;
}

export interface RecordingStatus {
  state: "idle" | "starting" | "recording" | "paused" | "stopping";
  session: RecordingSession | null;
  capture: CaptureSources | null;
}

export interface CaptureOptions {
  microphones: { uid: string; name: string }[];
  apps: { bundleId: string; name: string }[];
  displays: { id: number; name: string }[];
  tags: RecordingSession["tags"];
  lastUsedMicrophoneUid: string | null;
  lastUsedAppBundleId: string | null;
}

export interface StartRecordingOptions {
  title?: string;
  microphoneUid?: string;
  appBundleId?: string;
  screen?: boolean;
  displayId?: number;
  tagIds?: string[];
}

export type UpdateRecordingOptions =
  | { title: string; tagIds?: string[] }
  | { title?: string; tagIds: string[] };

export interface CalendarSuggestions {
  suggestions: { occurrenceId: string; title: string; start: string; end: string }[];
  suggestionsEnabled: boolean;
}

export interface SessionSummary {
  id: string;
  title: string;
  createdAt: string;
  duration: number;
  status: string;
  tags: RecordingSession["tags"];
}

export interface SessionDetail extends SessionSummary {
  transcript: string | null;
  transformations: {
    id: string;
    promptName: string;
    modelId: string;
    resultText: string;
    createdAt: string;
  }[];
}

export interface SessionQuery {
  q?: string;
  tag?: string;
  limit?: number;
  offset?: number;
}

export type ExportOutcome = "saved" | "cancelled" | "failed" | "unknown";

export interface SavedPrompt {
  id: string;
  name: string;
}

export type TransformationOperation =
  | { state: "running" }
  | { state: "succeeded"; transformationId: string }
  | { state: "failed"; code: string; message: string };

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export class ScribermanClient {
  private readonly baseURL: string;
  private pairing?: Promise<Credentials>;
  private pairedConnection?: Promise<void>;

  constructor(private readonly dependencies: ClientDependencies) {
    const text = String(dependencies.port ?? 47615);
    const port = Number(text);
    if (!/^[0-9]+$/.test(text) || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(strings.connection.invalidPort);
    }
    this.baseURL = `http://127.0.0.1:${port}`;
  }

  status(): Promise<RecordingStatus> {
    return this.request({ method: "GET", target: "/v1/status" });
  }

  captureOptions(): Promise<CaptureOptions> {
    return this.request({ method: "GET", target: "/v1/capture-options" });
  }

  startRecording(options: StartRecordingOptions = {}): Promise<RecordingStart> {
    return this.request({
      method: "POST",
      target: "/v1/recordings",
      body: Buffer.from(JSON.stringify(options), "utf8"),
      contentType: "application/json",
    });
  }

  quickStart(): Promise<RecordingStart> {
    return this.request({ method: "POST", target: "/v1/recordings/quick-start" });
  }

  stopRecording(): Promise<{ session: RecordingSession }> {
    return this.request({ method: "POST", target: "/v1/recordings/stop" });
  }

  pauseRecording(): Promise<{ session: RecordingSession }> {
    return this.request({ method: "POST", target: "/v1/recordings/pause" });
  }

  resumeRecording(): Promise<{ session: RecordingSession }> {
    return this.request({ method: "POST", target: "/v1/recordings/resume" });
  }

  updateCurrentRecording(options: UpdateRecordingOptions): Promise<{ session: RecordingSession }> {
    return this.request({
      method: "PATCH",
      target: "/v1/recordings/current",
      body: Buffer.from(JSON.stringify(options), "utf8"),
      contentType: "application/json",
    });
  }

  calendarSuggestions(): Promise<CalendarSuggestions> {
    return this.request({ method: "GET", target: "/v1/calendar/suggestions" });
  }

  startFromCalendar(occurrenceId: string): Promise<RecordingStart> {
    return this.request({
      method: "POST",
      target: "/v1/recordings/from-calendar",
      body: Buffer.from(JSON.stringify({ occurrenceId }), "utf8"),
      contentType: "application/json",
    });
  }

  listSessions(query: SessionQuery = {}): Promise<{ sessions: SessionSummary[] }> {
    const parameters = Object.entries(query)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => `${key}=${encodeURIComponent(String(value)).replace(/'/g, "%27")}`);
    const target = "/v1/sessions" + (parameters.length ? `?${parameters.join("&")}` : "");
    return this.request({ method: "GET", target });
  }

  sessionDetail(id: string): Promise<SessionDetail> {
    return this.request({ method: "GET", target: `/v1/sessions/${encodeURIComponent(id)}` });
  }

  latestSession(): Promise<SessionDetail> {
    return this.request({ method: "GET", target: "/v1/sessions/latest" });
  }

  async openSession(id: string): Promise<void> {
    await this.request({ method: "POST", target: `/v1/sessions/${encodeURIComponent(id)}/open` });
  }

  async revealSession(id: string): Promise<void> {
    await this.request({ method: "POST", target: `/v1/sessions/${encodeURIComponent(id)}/reveal` });
  }

  async exportSession(id: string): Promise<ExportOutcome> {
    try {
      const { outcome } = await this.request<{ outcome: Exclude<ExportOutcome, "unknown"> }>({
        method: "POST",
        target: `/v1/sessions/${encodeURIComponent(id)}/export`,
      });
      return outcome;
    } catch (error) {
      if (error instanceof TransportError && error.elapsedMs >= 55_000) return "unknown";
      throw error;
    }
  }

  listPrompts(): Promise<{ prompts: SavedPrompt[] }> {
    return this.request({ method: "GET", target: "/v1/prompts" });
  }

  startTransformation(sessionId: string, promptId: string): Promise<{ operationId: string }> {
    return this.request({
      method: "POST",
      target: `/v1/sessions/${encodeURIComponent(sessionId)}/transformations`,
      body: Buffer.from(JSON.stringify({ promptId }), "utf8"),
      contentType: "application/json",
    });
  }

  operation(id: string): Promise<TransformationOperation> {
    return this.request({ method: "GET", target: `/v1/operations/${encodeURIComponent(id)}` });
  }

  importAudio(name: string, body: Uint8Array): Promise<{ sessionId: string }> {
    return this.request({
      method: "POST", target: "/v1/imports", body, fileName: name, contentType: "application/octet-stream",
    });
  }

  // Explicit re-pairing does not clear the existing credentials. Concurrent calls
  // on this client share the same approval request, including React effect replay.
  pair(): Promise<Credentials> {
    if (!this.pairing) {
      this.pairing = this.performPairing().finally(() => { this.pairing = undefined; });
    }
    return this.pairing;
  }

  private async performPairing(): Promise<Credentials> {
    this.dependencies.onPairingState?.("waiting");
    let retrying = false;
    let busyRetries = 0;
    for (;;) {
      let credentials: Credentials;
      try {
        credentials = await this.pairOnce();
      } catch (error) {
        if (error instanceof TransportError && error.status === undefined && error.elapsedMs >= 55_000) {
          if (retrying) throw new PairingExpiredError();
          retrying = true;
          this.dependencies.onPairingState?.("retrying");
          continue;
        }
        if (retrying && error instanceof ScribermanAPIError && error.status === 409 &&
            error.code === "pairing_busy" && busyRetries < 3) {
          busyRetries++;
          await (this.dependencies.sleep ?? sleep)(1_000);
          continue;
        }
        throw error;
      }
      // Storage failures must never be interpreted as transport timeouts.
      await this.dependencies.credentials.save(credentials);
      this.dependencies.onPairingState?.("paired");
      return credentials;
    }
  }

  private async pairOnce(): Promise<Credentials> {
    const { response, body } = await this.send(this.baseURL + "/v1/pair", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: Buffer.from(JSON.stringify({ name: strings.clientName }), "utf8"),
      redirect: "error",
    });
    if (response.status !== 200) {
      const error = errorBody(body);
      if (!error) throw new InvalidResponseError();
      throw new ScribermanAPIError(response.status, error.code, error.message);
    }
    let value: unknown;
    try { value = JSON.parse(Buffer.from(body).toString("utf8")); }
    catch { throw new InvalidResponseError(); }
    if (typeof value !== "object" || value === null || !("clientId" in value) ||
        typeof value.clientId !== "string" || !value.clientId.trim() || !("secret" in value) ||
        typeof value.secret !== "string" || !/^[0-9a-f]{64}$/.test(value.secret)) {
      throw new InvalidResponseError();
    }
    return { clientId: value.clientId, secret: value.secret };
  }

  private async send(url: string, request: FetchRequest): Promise<{ response: FetchResponse; body: Uint8Array }> {
    const started = this.dependencies.now();
    let response: FetchResponse | undefined;
    try {
      response = await this.dependencies.fetch(url, request);
      return { response, body: new Uint8Array(await response.arrayBuffer()) };
    } catch (cause) {
      throw new TransportError(this.dependencies.now() - started, cause, response?.status);
    }
  }

  // Route-specific methods are added by the command tickets. This is the single
  // signed transport they use, including binary import bodies.
  async request<T>(options: RequestOptions): Promise<T> {
    const { method, target } = options;
    if (!target.startsWith("/v1/") || target.includes("#")) {
      throw new Error(strings.connection.invalidRequestTarget);
    }
    const url = new URL(this.baseURL + target);
    if (url.origin !== this.baseURL || url.pathname + url.search !== target) {
      throw new Error(strings.connection.invalidRequestTarget);
    }
    const stored = await this.dependencies.credentials.load();
    if (stored && this.dependencies.preparePairedConnection) {
      await (this.pairedConnection ??= this.dependencies.preparePairedConnection(this.baseURL));
    }
    const credentials = stored ?? await this.pair();
    if (!credentials.clientId) throw new Error(strings.connection.invalidClientId);
    const secret = decodeSecret(credentials.secret);
    // Snapshot bytes so a caller cannot mutate a body after it was signed.
    const body = Buffer.from(options.body ?? []);
    const timestamp = String(Math.floor(this.dependencies.now() / 1000));
    if (!/^[0-9]+$/.test(timestamp)) throw new Error(strings.connection.invalidTimestamp);
    const random = this.dependencies.randomBytes(16);
    if (random.byteLength !== 16) throw new Error(strings.connection.invalidNonceLength);
    const nonce = Buffer.from(random).toString("hex");
    const bodyHash = sha256(body);
    const requestHeaders: Record<string, string> = {
      [headers.client]: credentials.clientId,
      [headers.timestamp]: timestamp,
      [headers.nonce]: nonce,
      [headers.bodyHash]: bodyHash,
      [headers.signature]: signature(secret, [method, target, timestamp, nonce, bodyHash]),
    };
    if (options.contentType) requestHeaders["Content-Type"] = options.contentType;
    if (options.fileName !== undefined) requestHeaders["X-Scriberman-File-Name"] = encodeURIComponent(options.fileName);
    const { response, body: responseBody } = await this.send(url.href, {
      method,
      headers: requestHeaders,
      ...(options.body === undefined ? {} : { body }),
      redirect: "error",
    });
    const expected = signature(secret, [nonce, String(response.status), sha256(responseBody)]);
    if (!signaturesEqual(response.headers.get(headers.signature), expected)) {
      throw new ResponseSignatureError(response.status, errorBody(responseBody));
    }
    if (response.status < 200 || response.status >= 300) {
      const error = errorBody(responseBody);
      if (!error) throw new InvalidResponseError();
      throw new ScribermanAPIError(response.status, error.code, error.message);
    }
    try {
      return JSON.parse(Buffer.from(responseBody).toString("utf8")) as T;
    } catch {
      throw new InvalidResponseError();
    }
  }
}
