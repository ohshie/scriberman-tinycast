import { showToast, Toast } from "@raycast/api";
import { createClient } from "./api/runtime";
import { pauseResumeFailure } from "./pause-resume";
import { strings } from "./strings";

export default async function Command(): Promise<void> {
  const toast = await showToast({ style: Toast.Style.Animated, title: strings.recording.resuming });
  try {
    await createClient().resumeRecording();
  } catch (error) {
    toast.style = Toast.Style.Failure;
    toast.title = pauseResumeFailure(error);
    return;
  }
  toast.style = Toast.Style.Success;
  toast.title = strings.recording.resumed;
}
