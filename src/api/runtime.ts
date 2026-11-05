import { getPreferenceValues, LocalStorage, showToast, Toast } from "@raycast/api";
import { execFile } from "child_process";
import { randomBytes } from "crypto";
import { promisify } from "util";
import { Credentials, CredentialStore, ScribermanClient } from "./client";
import { strings } from "../strings";

const credentialKey = "scriberman.credentials.v1";
const bundleId = "com.ohshie.scriberman.app";
const run = promisify(execFile);

async function preparePairedConnection(baseURL: string): Promise<void> {
  const check = `
    ObjC.import("AppKit");
    ["${bundleId}", "com.ohshie.scriberman-dev.app"].some(id =>
      $.NSRunningApplication.runningApplicationsWithBundleIdentifier(id).count > 0)
  `;
  const running = await run("/usr/bin/osascript", ["-l", "JavaScript", "-e", check], { timeout: 2_000 })
    .then(({ stdout }) => stdout.trim(), () => undefined);
  if (running !== "false") return;

  const launched = await run("/usr/bin/open", ["-g", "-b", bundleId], { timeout: 3_000 })
    .then(() => true, () => false);
  if (!launched) return;

  // Wait for the listener before sending a signed request that might change data.
  const port = new URL(baseURL).port;
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const ready = await run("/usr/bin/nc", ["-z", "-G", "1", "127.0.0.1", port], { timeout: 1_000 })
      .then(() => true, () => false);
    if (ready) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 250));
  }
}

export const credentialStore: CredentialStore = {
  async load() {
    const stored = await LocalStorage.getItem<string>(credentialKey);
    if (stored === undefined) return undefined;
    const value: unknown = JSON.parse(stored);
    if (typeof value !== "object" || value === null || !("clientId" in value) ||
        !("secret" in value) || typeof value.clientId !== "string" || typeof value.secret !== "string") {
      throw new Error(strings.connection.invalidStoredCredentials);
    }
    return { clientId: value.clientId, secret: value.secret };
  },
  async save(credentials: Credentials) {
    await LocalStorage.setItem(credentialKey, JSON.stringify(credentials));
  },
};

export function createClient(): ScribermanClient {
  const { port } = getPreferenceValues<{ port: string }>();
  return new ScribermanClient({
    fetch: (url, options) => fetch(url, { ...options, body: options.body as BodyInit | undefined }),
    now: Date.now,
    randomBytes,
    credentials: credentialStore,
    port,
    preparePairedConnection,
    onPairingState: (state) => {
      void showToast({
        style: state === "paired" ? Toast.Style.Success : Toast.Style.Animated,
        title: state === "waiting" ? strings.pairingWaiting : state === "retrying" ? strings.pairingRetrying : strings.pairingSucceeded,
      }).catch(console.error);
    },
  });
}
