import type { ScribermanClient } from "./api/client";
import { strings } from "./strings";

const intervalMs = 10_000;
const limitMs = 60_000;

export class PromptRunError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = "PromptRunError";
  }
}

function wait(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(finish, milliseconds);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    }
    signal.addEventListener("abort", finish, { once: true });
  });
}

export async function pollPromptResult(
  client: ScribermanClient,
  sessionId: string,
  operationId: string,
  signal: AbortSignal,
  clock = { now: Date.now, wait },
): Promise<{ kind: "result"; text: string } | { kind: "expired" } | { kind: "abandoned" }> {
  const startedAt = clock.now();
  for (let next = intervalMs; next <= limitMs; next += intervalMs) {
    if (signal.aborted) return { kind: "abandoned" };
    const elapsed = clock.now() - startedAt;
    if (elapsed >= limitMs) break;
    if (next > elapsed) await clock.wait(next - elapsed, signal);
    if (signal.aborted) return { kind: "abandoned" };

    const operation = await client.operation(operationId);
    if (signal.aborted) return { kind: "abandoned" };
    if (operation.state === "running") continue;
    if (operation.state === "failed") throw new PromptRunError(operation.code, operation.message);

    const session = await client.sessionDetail(sessionId);
    if (signal.aborted) return { kind: "abandoned" };
    const result = session.transformations.find(({ id }) => id === operation.transformationId);
    if (!result) throw new Error(strings.ai.resultMissing);
    return { kind: "result", text: result.resultText };
  }
  return { kind: "expired" };
}
