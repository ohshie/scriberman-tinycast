import { Action, ActionPanel, Detail, List, showToast, Toast } from "@raycast/api";
import { useEffect, useRef, useState } from "react";
import type { CalendarSuggestions, RecordingStart, ScribermanClient } from "./api/client";
import { createClient } from "./api/runtime";
import { errorMessage } from "./error-message";
import { recordingStarted } from "./recording-feedback";
import { strings } from "./strings";

const navigationTitle = strings.commands["start-from-calendar"].title;

export default function Command() {
  const clientRef = useRef<ScribermanClient | undefined>(undefined);
  const [calendar, setCalendar] = useState<CalendarSuggestions>();
  const [loadError, setLoadError] = useState<string>();
  const [result, setResult] = useState<RecordingStart>();
  const [starting, setStarting] = useState(false);
  const startPending = useRef(false);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const client = (clientRef.current ??= createClient());
        const suggestions = await client.calendarSuggestions();
        if (active) setCalendar(suggestions);
      } catch (error) {
        if (active) setLoadError(errorMessage(error));
      }
    }
    void load();
    return () => { active = false; };
  }, []);

  async function start(occurrenceId: string) {
    const client = clientRef.current;
    if (!client || startPending.current) return;
    startPending.current = true;
    setStarting(true);
    try {
      setResult(await client.startFromCalendar(occurrenceId));
    } catch (error) {
      startPending.current = false;
      setStarting(false);
      await showToast({ style: Toast.Style.Failure, title: errorMessage(error) });
    }
  }

  if (result) {
    const feedback = recordingStarted(result.capture);
    return <Detail navigationTitle={navigationTitle} markdown={`# ${feedback.title}\n\n${feedback.message}`} />;
  }

  const emptyTitle = loadError ?? (calendar?.suggestionsEnabled === false
    ? strings.calendar.suggestionsOff
    : strings.calendar.noSuggestions);

  return (
    <List navigationTitle={navigationTitle} isLoading={starting || (!calendar && loadError === undefined)}>
      {(calendar || loadError !== undefined) && <List.EmptyView title={emptyTitle} />}
      {calendar?.suggestions.map(({ occurrenceId, title, start: startsAt }) => (
        <List.Item
          key={occurrenceId}
          title={title}
          subtitle={new Date(startsAt).toLocaleString()}
          actions={starting ? undefined : (
            <ActionPanel>
              <Action title={strings.recording.start} onAction={() => start(occurrenceId)} />
            </ActionPanel>
          )}
        />
      ))}
    </List>
  );
}
