import { Action, ActionPanel, Detail, Form, showToast, Toast } from "@raycast/api";
import { useEffect, useRef, useState } from "react";
import type { CaptureOptions, RecordingStart, ScribermanClient } from "./api/client";
import { createClient } from "./api/runtime";
import { captureChoice, captureDefaults, captureOptionValue, defaultCaptureOption, type CaptureFormValues } from "./capture-options";
import { errorMessage } from "./error-message";
import { recordingStarted } from "./recording-feedback";
import { strings } from "./strings";

const navigationTitle = strings.commands["start-with-options"].title;

export default function Command() {
  const clientRef = useRef<ScribermanClient | undefined>(undefined);
  const [options, setOptions] = useState<CaptureOptions>();
  const [loadError, setLoadError] = useState<string>();
  const [screen, setScreen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submissionPending = useRef(false);
  const [result, setResult] = useState<RecordingStart>();

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const client = (clientRef.current ??= createClient());
        const result = await client.captureOptions();
        if (active) setOptions(result);
      } catch (error) {
        if (active) setLoadError(errorMessage(error));
      }
    }
    void load();
    return () => { active = false; };
  }, []);

  const copy = strings.recording;
  const defaults = options && captureDefaults(options);
  const firstDisplay = options?.displays[0];

  async function submit(values: CaptureFormValues) {
    const client = clientRef.current;
    if (!client || !options || submissionPending.current) return;
    submissionPending.current = true;
    setSubmitting(true);
    try {
      setResult(await client.startRecording(captureChoice(values, screen, options)));
    } catch (error) {
      submissionPending.current = false;
      setSubmitting(false);
      await showToast({ style: Toast.Style.Failure, title: errorMessage(error) });
    }
  }

  if (result) {
    const feedback = recordingStarted(result.capture);
    return <Detail navigationTitle={navigationTitle} markdown={`# ${feedback.title}\n\n${feedback.message}`} />;
  }

  return (
    <Form
      navigationTitle={navigationTitle}
      isLoading={submitting || (!options && loadError === undefined)}
      actions={submitting || !options ? undefined : (
        <ActionPanel>
          <Action.SubmitForm<CaptureFormValues> title={copy.start} onSubmit={submit} />
        </ActionPanel>
      )}
    >
      <Form.TextField id="title" title={copy.title} placeholder={copy.titlePlaceholder} />
      {loadError !== undefined && <Form.Description text={loadError} />}
      {options && defaults && (
        <>
          <Form.Dropdown id="microphone" title={copy.microphone} defaultValue={defaults.microphone}>
            <Form.Dropdown.Item value={defaultCaptureOption} title={copy.defaultMicrophone} />
            {options.microphones.map(({ uid, name }) => (
              <Form.Dropdown.Item key={uid} value={captureOptionValue(uid)} title={name} />
            ))}
          </Form.Dropdown>
          <Form.Dropdown id="app" title={copy.appAudio} defaultValue={defaults.app}>
            <Form.Dropdown.Item value={defaultCaptureOption} title={copy.noAppAudio} />
            {options.apps.map(({ bundleId, name }) => (
              <Form.Dropdown.Item key={bundleId} value={captureOptionValue(bundleId)} title={name} />
            ))}
          </Form.Dropdown>
          {firstDisplay && <Form.Checkbox id="screen" label={copy.screen} value={screen} onChange={setScreen} />}
          {screen && firstDisplay && (
            <Form.Dropdown id="displayId" title={copy.display} defaultValue={String(firstDisplay.id)}>
              {options.displays.map(({ id, name }) => <Form.Dropdown.Item key={id} value={String(id)} title={name} />)}
            </Form.Dropdown>
          )}
          {options.tags.length > 0 && (
            <Form.TagPicker id="tagIds" title={copy.tags}>
              {options.tags.map(({ id, name }) => <Form.TagPicker.Item key={id} value={id} title={name} />)}
            </Form.TagPicker>
          )}
        </>
      )}
    </Form>
  );
}
