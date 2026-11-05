import { showToast, Toast } from "@raycast/api";
import type { CaptureSources } from "./api/client";
import { createClient } from "./api/runtime";
import { errorMessage } from "./error-message";
import { recordingStarted } from "./recording-feedback";

export default async function Command(): Promise<void> {
  let capture: CaptureSources;
  try {
    ({ capture } = await createClient().quickStart());
  } catch (error) {
    await showToast({ style: Toast.Style.Failure, title: errorMessage(error) });
    return;
  }
  await showToast({ style: Toast.Style.Success, ...recordingStarted(capture) });
}
