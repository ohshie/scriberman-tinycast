import type { CaptureOptions, StartRecordingOptions } from "./api/client";

export type CaptureFormValues = {
  title?: string;
  microphone?: string;
  app?: string;
  displayId?: string;
  tagIds?: string[];
};

export const defaultCaptureOption = "default";

export function captureOptionValue(id: string): string {
  return `option:${id}`;
}

export function captureDefaults(options: CaptureOptions) {
  const microphone = options.microphones.find(({ uid }) => uid === options.lastUsedMicrophoneUid);
  const app = options.apps.find(({ bundleId }) => bundleId === options.lastUsedAppBundleId);
  return {
    microphone: microphone ? captureOptionValue(microphone.uid) : defaultCaptureOption,
    app: app ? captureOptionValue(app.bundleId) : defaultCaptureOption,
  };
}

export function captureChoice(values: CaptureFormValues, screen: boolean, options: CaptureOptions): StartRecordingOptions {
  const choice: StartRecordingOptions = {};
  const title = values.title?.trim();
  if (title) choice.title = title;
  const microphone = options.microphones.find(({ uid }) => captureOptionValue(uid) === values.microphone);
  const app = options.apps.find(({ bundleId }) => captureOptionValue(bundleId) === values.app);
  if (microphone) choice.microphoneUid = microphone.uid;
  if (app) choice.appBundleId = app.bundleId;
  if (screen) {
    const display = options.displays.find(({ id }) => String(id) === values.displayId) ?? options.displays[0];
    if (display) {
      choice.screen = true;
      choice.displayId = display.id;
    }
  }
  if (values.tagIds?.length) choice.tagIds = values.tagIds;
  return choice;
}
