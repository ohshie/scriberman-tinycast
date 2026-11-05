import type { CaptureSources } from "./api/client";
import { strings } from "./strings";

export function recordingStarted(capture: CaptureSources): { title: string; message: string } {
  const copy = strings.recording;
  const microphone = capture.microphoneUid === null ? copy.defaultMicrophone : copy.microphone;
  if (capture.appBundleId === null && capture.displayId === null) {
    return { title: copy.microphoneOnly, message: microphone };
  }

  const sources = [microphone];
  if (capture.appBundleId !== null) sources.push(copy.appAudio);
  if (capture.displayId !== null) sources.push(copy.screenCapture);
  return { title: copy.started, message: sources.join(", ") };
}
