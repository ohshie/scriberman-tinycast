import { ScribermanAPIError } from "./api/client";
import { errorMessage } from "./error-message";
import { strings } from "./strings";

// not_recording also covers a pause cancelled while it waited for microphone audio.
export function pauseResumeFailure(error: unknown): string {
  if (error instanceof ScribermanAPIError && error.code === "not_recording") return strings.recording.noRecording;
  return errorMessage(error);
}
