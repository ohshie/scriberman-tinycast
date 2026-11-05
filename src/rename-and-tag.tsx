import { Action, ActionPanel, Detail, Form, showToast, Toast } from "@raycast/api";
import { useEffect, useRef, useState } from "react";
import type { RecordingSession, ScribermanClient } from "./api/client";
import { createClient } from "./api/runtime";
import { errorMessage } from "./error-message";
import { recordingUpdate, tagsToAdd, type RecordingEditValues } from "./recording-update";
import { strings } from "./strings";

const navigationTitle = strings.commands["rename-and-tag"].title;
const copy = strings.recording;

export default function Command() {
  const clientRef = useRef<ScribermanClient | undefined>(undefined);
  const [session, setSession] = useState<RecordingSession | null>();
  const [assignable, setAssignable] = useState<RecordingSession["tags"]>([]);
  const [loadError, setLoadError] = useState<string>();

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const client = (clientRef.current ??= createClient());
        const status = await client.status();
        if (!active) return;
        if (status.state !== "recording" || !status.session) {
          setSession(null);
          return;
        }
        const { tags } = await client.captureOptions();
        if (active) {
          setAssignable(tags);
          setSession(status.session);
        }
      } catch (error) {
        if (active) setLoadError(errorMessage(error));
      }
    }
    void load();
    return () => { active = false; };
  }, []);

  if (session && clientRef.current) {
    return (
      <EditRecording
        key={session.id}
        client={clientRef.current}
        session={session}
        assignable={assignable}
        onRecordingChanged={setSession}
      />
    );
  }

  const message = loadError ?? (session === null ? copy.noRecording : undefined);
  return (
    <Form navigationTitle={navigationTitle} isLoading={message === undefined}>
      {message !== undefined && <Form.Description text={message} />}
    </Form>
  );
}

function EditRecording({
  client,
  session,
  assignable,
  onRecordingChanged,
}: {
  client: ScribermanClient;
  session: RecordingSession;
  assignable: RecordingSession["tags"];
  onRecordingChanged: (session: RecordingSession | null) => void;
}) {
  const savePending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const available = tagsToAdd(session, assignable);

  async function save(values: RecordingEditValues) {
    if (savePending.current) return;
    const update = recordingUpdate(session, assignable, values);
    if (typeof update === "string") {
      await showToast({ style: Toast.Style.Failure, title: copy[update] });
      return;
    }

    savePending.current = true;
    setSaving(true);
    try {
      const status = await client.status();
      const current = status.state === "recording" ? status.session : null;
      if (current?.id !== session.id) {
        onRecordingChanged(current);
        return;
      }
      await client.updateCurrentRecording(update);
      setSaved(true);
    } catch (error) {
      savePending.current = false;
      setSaving(false);
      await showToast({ style: Toast.Style.Failure, title: errorMessage(error) });
    }
  }

  if (saved) return <Detail navigationTitle={navigationTitle} markdown={copy.updated} />;

  return (
    <Form
      navigationTitle={navigationTitle}
      isLoading={saving}
      actions={saving ? undefined : (
        <ActionPanel>
          <Action.SubmitForm<RecordingEditValues> title={copy.saveChanges} onSubmit={save} />
        </ActionPanel>
      )}
    >
      <Form.TextField id="title" title={copy.title} defaultValue={session.title} />
      <Form.Description
        title={copy.appliedTags}
        text={session.tags.length ? session.tags.map(({ name }) => name).join(", ") : copy.noAppliedTags}
      />
      {available.length > 0 && (
        <Form.TagPicker id="tagIds" title={copy.tagsToAdd}>
          {available.map(({ id, name }) => <Form.TagPicker.Item key={id} value={id} title={name} />)}
        </Form.TagPicker>
      )}
    </Form>
  );
}
