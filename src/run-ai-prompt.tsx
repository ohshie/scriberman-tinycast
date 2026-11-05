import { Action, ActionPanel, Clipboard, Detail, List, showToast, Toast } from "@raycast/api";
import { useEffect, useRef, useState } from "react";
import { ScribermanAPIError, type SavedPrompt, type ScribermanClient, type SessionSummary } from "./api/client";
import { createClient } from "./api/runtime";
import { errorMessage } from "./error-message";
import { pollPromptResult, PromptRunError } from "./prompt-run";
import { sessionAccessories, sessionDate } from "./session-display";
import { strings } from "./strings";
import { useSessionPages } from "./use-session-pages";

const title = strings.commands["run-ai-prompt"].title;
const copy = strings.ai;

export default function Command() {
  const clientRef = useRef<ScribermanClient | undefined>(undefined);
  const [prompts, setPrompts] = useState<SavedPrompt[]>();
  const [failure, setFailure] = useState<string>();

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const client = (clientRef.current ??= createClient());
        const response = await client.listPrompts();
        if (active) setPrompts(response.prompts);
      } catch (error) {
        if (active) setFailure(errorMessage(error));
      }
    }
    void load();
    return () => { active = false; };
  }, []);

  const client = clientRef.current;
  return (
    <List navigationTitle={title} searchBarPlaceholder={copy.searchPrompts} isLoading={!prompts && failure === undefined}>
      {(prompts || failure !== undefined) && <List.EmptyView title={failure ?? copy.noPrompts} />}
      {client && prompts?.map((prompt) => (
        <List.Item key={prompt.id} title={prompt.name} actions={(
          <ActionPanel>
            <Action.Push title={copy.chooseSession} target={<ChooseSession client={client} prompt={prompt} />} />
          </ActionPanel>
        )} />
      ))}
    </List>
  );
}

function ChooseSession({ client, prompt }: { client: ScribermanClient; prompt: SavedPrompt }) {
  const [query, setQuery] = useState("");
  const [latest, setLatest] = useState<SessionSummary | null>();
  const pages = useSessionPages(client, query);
  useEffect(() => {
    let active = true;
    void client.latestSession().then(
      (session) => { if (active) setLatest(session); },
      (error: unknown) => {
        if (!active) return;
        setLatest(null);
        if (!(error instanceof ScribermanAPIError && error.status === 404 && error.code === "not_found")) {
          void showToast({ style: Toast.Style.Failure, title: errorMessage(error) }).catch(console.error);
        }
      },
    );
    return () => { active = false; };
  }, [client]);

  async function loadMore() {
    try { await pages.loadMore(); }
    catch (error) { await showToast({ style: Toast.Style.Failure, title: errorMessage(error) }); }
  }

  function item(session: SessionSummary) {
    return (
      <List.Item
        key={session.id}
        title={session.title}
        subtitle={sessionDate(session)}
        accessories={sessionAccessories(session)}
        actions={(
          <ActionPanel>
            <Action.Push title={copy.runPrompt} target={<RunPrompt client={client} prompt={prompt} session={session} />} />
          </ActionPanel>
        )}
      />
    );
  }

  const defaultSession = query.trim() ? null : latest;
  const loading = pages.isLoading || latest === undefined;
  return (
    <List
      navigationTitle={copy.chooseSession}
      searchBarPlaceholder={strings.sessions.search}
      searchText={query}
      onSearchTextChange={setQuery}
      filtering={false}
      isLoading={loading}
    >
      {!loading && <List.EmptyView title={pages.error !== undefined ? errorMessage(pages.error) : copy.noSessions} />}
      {defaultSession && <List.Section title={copy.latestSession}>{item(defaultSession)}</List.Section>}
      {pages.sessions.filter(({ id }) => id !== defaultSession?.id).map(item)}
      {pages.hasMore && <List.Item title={strings.sessions.loadMore} actions={(
        <ActionPanel><Action title={strings.sessions.loadMore} onAction={loadMore} /></ActionPanel>
      )} />}
    </List>
  );
}

function RunPrompt({ client, prompt, session }: { client: ScribermanClient; prompt: SavedPrompt; session: SessionSummary }) {
  const operation = useRef<Promise<{ operationId: string }> | undefined>(undefined);
  const [result, setResult] = useState<string>();
  const [failure, setFailure] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function run() {
      try {
        const { operationId } = await (operation.current ??= client.startTransformation(session.id, prompt.id));
        if (signal.aborted) return;
        const outcome = await pollPromptResult(client, session.id, operationId, signal);
        if (signal.aborted) return;
        if (outcome.kind === "result") setResult(outcome.text);
        else if (outcome.kind === "expired") setFailure(copy.pollingEnded);
      } catch (error) {
        if (signal.aborted) return;
        const message = error instanceof PromptRunError ? `${error.code}\n\n${error.message}` : errorMessage(error);
        setFailure(message);
      }
    }
    void run();
    return () => controller.abort();
  }, [client, session.id, prompt.id]);

  async function copyResult() {
    if (result === undefined) return;
    try {
      await Clipboard.copy(result);
      await showToast({ style: Toast.Style.Success, title: strings.clipboard.aiResultCopied });
    } catch (error) {
      await showToast({ style: Toast.Style.Failure, title: errorMessage(error) });
    }
  }

  const markdown = result ?? failure?.replace(/[\\`*_{}\[\]()<>#+.!|~-]/g, "\\$&") ?? copy.running;
  return (
    <Detail
      navigationTitle={copy.result}
      isLoading={result === undefined && failure === undefined}
      markdown={markdown}
      actions={result !== undefined ? (
        <ActionPanel><Action title={copy.copyResult} onAction={copyResult} /></ActionPanel>
      ) : undefined}
    />
  );
}
