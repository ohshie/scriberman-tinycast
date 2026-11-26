import type { RecordingSession, RecordingStatus, UpdateRecordingOptions } from "./api/client";

// Scriberman accepts title and tag edits while the recording runs or is paused.
export function currentRecording(status: RecordingStatus): RecordingSession | null {
  return status.state === "recording" || status.state === "paused" ? status.session : null;
}

export type RecordingEditValues = { title?: string; tagIds?: string[] };

export function tagsToAdd(session: RecordingSession, assignable: RecordingSession["tags"]) {
  const applied = new Set(session.tags.map(({ id }) => id));
  return assignable.filter(({ id }) => !applied.has(id));
}

export function recordingUpdate(
  session: RecordingSession,
  assignable: RecordingSession["tags"],
  values: RecordingEditValues,
): UpdateRecordingOptions | "emptyTitle" | "noChanges" {
  const title = values.title !== undefined && values.title !== session.title ? values.title.trim() : undefined;
  if (title === "") return "emptyTitle";

  const selected = new Set(values.tagIds);
  const tagIds = tagsToAdd(session, assignable).filter(({ id }) => selected.has(id)).map(({ id }) => id);
  if (title !== undefined && title !== session.title) {
    return tagIds.length ? { title, tagIds } : { title };
  }
  return tagIds.length ? { tagIds } : "noChanges";
}
