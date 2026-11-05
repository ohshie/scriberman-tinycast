import { ResponseSignatureError, ScribermanAPIError, TransportError } from "./api/client";
import { strings } from "./strings";

// Preserve the server's message and add local guidance for known failures.
export function errorMessage(error: unknown): string {
  if (error instanceof ScribermanAPIError) {
    if (error.code === "unauthorized") return `${error.message}\n\n${strings.pairAgain}`;
    if (error.code === "forbidden_caller") return `${error.message}\n\n${strings.connection.forbiddenCaller}`;
    return error.message;
  }
  if (error instanceof ResponseSignatureError) {
    const reported = error.reportedError;
    const hint = error.status === 401 && reported?.code === "unauthorized" ? `\n\n${strings.pairAgain}` : "";
    return error.message + (reported ? `\n\n${reported.message}` : "") + hint;
  }
  if (error instanceof TransportError && error.status === undefined) {
    return `${strings.connection.noResponse}\n\n${error.message}`;
  }
  return error instanceof Error ? error.message : String(error);
}
