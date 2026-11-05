import { Action, ActionPanel, Clipboard, List, showToast, Toast } from "@raycast/api";
import { useEffect, useRef, useState } from "react";
import type { RecordingSession, ScribermanClient } from "./api/client";
import { createClient } from "./api/runtime";
import { errorMessage } from "./error-message";
import { copySessionContent } from "./session-copy";
import { sessionAccessories, sessionDate } from "./session-display";
import { strings } from "./strings";
import { useSessionPages } from "./use-session-pages";

const copy = strings.sessions;
const allTags = "all";

export default function Command() {
  const clientRef = useRef<ScribermanClient | undefined>(undefined);
  const [client, setClient] = useState<ScribermanClient>();
  const [loadError, setLoadError] = useState<unknown>();
  const [tags, setTags] = useState<RecordingSession["tags"]>([]);
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState(allTags);
  const pages = useSessionPages(client, query, tag === allTags ? undefined : tag);
  const exporting = useRef(false);

  useEffect(() => {
    let active = true;
    async function loadTags() {
      try {
        const connection = (clientRef.current ??= createClient());
        setClient(connection);
        const { tags } = await connection.captureOptions();
        if (active) setTags(tags);
      } catch (error) {
        if (!active) return;
        if (clientRef.current) await showToast({ style: Toast.Style.Failure, title: errorMessage(error) });
        else setLoadError(error);
      }
    }
    void loadTags();
    return () => { active = false; };
  }, []);

  async function report(action: () => Promise<void>) {
    try { await action(); }
    catch (error) { await showToast({ style: Toast.Style.Failure, title: errorMessage(error) }); }
  }

  async function exportTranscript(id: string) {
    if (!client || exporting.current) return;
    exporting.current = true;
    try {
      const toast = await showToast({ style: Toast.Style.Animated, title: copy.exportWaiting });
      try {
        const outcome = await client.exportSession(id);
        toast.title = {
          saved: copy.exportSaved, cancelled: copy.exportCancelled, failed: copy.exportFailed, unknown: copy.exportUnknown,
        }[outcome];
        toast.style = outcome === "saved" || outcome === "cancelled" ? Toast.Style.Success : Toast.Style.Failure;
      } catch (error) {
        toast.title = errorMessage(error);
        toast.style = Toast.Style.Failure;
      }
    } finally {
      exporting.current = false;
    }
  }

  const failure = loadError ?? pages.error;
  const emptyTitle = failure !== undefined ? errorMessage(failure)
    : query.trim() || tag !== allTags ? copy.noMatches : copy.noSessions;

  return (
    <List
      navigationTitle={strings.commands.sessions.title}
      isLoading={pages.isLoading || (!client && loadError === undefined)}
      filtering={false}
      searchText={query}
      onSearchTextChange={setQuery}
      searchBarPlaceholder={copy.search}
      searchBarAccessory={(
        <List.Dropdown tooltip={copy.allTags} value={tag} onChange={setTag}>
          <List.Dropdown.Item title={copy.allTags} value={allTags} />
          {tags.map(({ id, name }) => <List.Dropdown.Item key={id} value={id} title={name} />)}
        </List.Dropdown>
      )}
    >
      {!pages.isLoading && <List.EmptyView title={emptyTitle} />}
      {client && pages.sessions.map((session) => (
        <List.Item
          key={session.id}
          title={session.title}
          subtitle={sessionDate(session)}
          accessories={sessionAccessories(session)}
          actions={(
            <ActionPanel>
              <Action title={copy.open} onAction={() => report(() => client.openSession(session.id))} />
              <Action title={copy.copyTranscript} onAction={() => report(async () => {
                const detail = await client.sessionDetail(session.id);
                const title = await copySessionContent(detail, "transcript", (text) => Clipboard.copy(text));
                await showToast({ style: Toast.Style.Success, title });
              })} />
              <Action title={copy.copyAIResults} onAction={() => report(async () => {
                const detail = await client.sessionDetail(session.id);
                const title = await copySessionContent(detail, "aiResults", (text) => Clipboard.copy(text));
                await showToast({ style: Toast.Style.Success, title });
              })} />
              <Action title={copy.export} onAction={() => report(() => exportTranscript(session.id))} />
              <Action title={copy.reveal} onAction={() => report(() => client.revealSession(session.id))} />
            </ActionPanel>
          )}
        />
      ))}
      {pages.hasMore && <List.Item title={copy.loadMore} actions={(
        <ActionPanel><Action title={copy.loadMore} onAction={() => report(pages.loadMore)} /></ActionPanel>
      )} />}
    </List>
  );
}
