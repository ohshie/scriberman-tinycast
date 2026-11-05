import { Action, ActionPanel, Detail, Form, showToast, Toast } from "@raycast/api";
import { readFile, stat } from "fs/promises";
import { useRef, useState } from "react";
import type { ScribermanClient } from "./api/client";
import { createClient } from "./api/runtime";
import { importAudioFile } from "./audio-import";
import { errorMessage } from "./error-message";
import { strings } from "./strings";

const title = strings.commands["import-audio"].title;
const copy = strings.audioImport;

export default function Command() {
  const clientRef = useRef<ScribermanClient | undefined>(undefined);
  const pending = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [sessionId, setSessionId] = useState<string>();

  async function submit({ file }: { file?: string[] }) {
    if (pending.current) return;
    const path = file?.[0];
    if (!path) {
      await showToast({ style: Toast.Style.Failure, title: copy.fileRequired });
      return;
    }
    pending.current = true;
    setUploading(true);
    try {
      const client = (clientRef.current ??= createClient());
      const result = await importAudioFile(client, path, { readFile, stat });
      setSessionId(result.sessionId);
    } catch (error) {
      pending.current = false;
      setUploading(false);
      await showToast({ style: Toast.Style.Failure, title: errorMessage(error) });
    }
  }

  async function openSession() {
    if (!sessionId || !clientRef.current) return;
    try { await clientRef.current.openSession(sessionId); }
    catch (error) { await showToast({ style: Toast.Style.Failure, title: errorMessage(error) }); }
  }

  if (sessionId) {
    return <Detail navigationTitle={title} markdown={copy.accepted} actions={(
      <ActionPanel><Action title={copy.openSession} onAction={openSession} /></ActionPanel>
    )} />;
  }

  return (
    <Form navigationTitle={title} isLoading={uploading} actions={uploading ? undefined : (
      <ActionPanel><Action.SubmitForm title={copy.submit} onSubmit={submit} /></ActionPanel>
    )}>
      <Form.FilePicker id="file" title={copy.file} allowMultipleSelection={false} canChooseDirectories={false} />
      {uploading && <Form.Description text={copy.uploading} />}
    </Form>
  );
}
