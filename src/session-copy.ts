import { ScribermanAPIError, type ScribermanClient, type SessionDetail } from "./api/client";
import { strings } from "./strings";

type Content = "transcript" | "latestAIResult" | "aiResults";
type CopyText = (text: string) => Promise<void>;

export async function copySessionContent(session: SessionDetail, content: Content, copy: CopyText): Promise<string> {
  const labels = strings.clipboard;
  if (content === "transcript") {
    if (!session.transcript) throw new Error(labels.noTranscript);
    await copy(session.transcript);
    return labels.transcriptCopied;
  }

  if (content === "latestAIResult") {
    const result = session.transformations.at(-1)?.resultText;
    if (!result) throw new Error(labels.noLatestAIResult);
    await copy(result);
    return labels.aiResultCopied;
  }

  const results = session.transformations.filter(({ resultText }) => resultText.length > 0);
  if (!results.length) throw new Error(labels.noAIResults);
  await copy(results.map(({ promptName, resultText }) => `${promptName}\n${resultText}`).join("\n\n"));
  return labels.aiResultsCopied;
}

export async function copyLatestContent(
  client: ScribermanClient,
  content: "transcript" | "latestAIResult",
  copy: CopyText,
): Promise<string> {
  let session: SessionDetail;
  try {
    session = await client.latestSession();
  } catch (error) {
    if (error instanceof ScribermanAPIError && error.status === 404 && error.code === "not_found") {
      throw new Error(strings.clipboard.noLatestSession);
    }
    throw error;
  }
  return copySessionContent(session, content, copy);
}
