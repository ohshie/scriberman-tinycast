import { Clipboard, showToast, Toast } from "@raycast/api";
import { createClient } from "./api/runtime";
import { errorMessage } from "./error-message";
import { copyLatestContent } from "./session-copy";

export default async function Command(): Promise<void> {
  let title: string;
  try {
    title = await copyLatestContent(createClient(), "latestAIResult", (text) => Clipboard.copy(text));
  } catch (error) {
    await showToast({ style: Toast.Style.Failure, title: errorMessage(error) });
    return;
  }
  await showToast({ style: Toast.Style.Success, title });
}
