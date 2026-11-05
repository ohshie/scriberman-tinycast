import { showToast, Toast } from "@raycast/api";
import { createClient } from "./api/runtime";
import { errorMessage } from "./error-message";
import { strings } from "./strings";

export default async function Command(): Promise<void> {
  try {
    await createClient().stopRecording();
  } catch (error) {
    await showToast({ style: Toast.Style.Failure, title: errorMessage(error) });
    return;
  }
  await showToast({ style: Toast.Style.Success, title: strings.recording.stopped });
}
