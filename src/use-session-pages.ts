import { useEffect, useRef, useState } from "react";
import type { ScribermanClient, SessionSummary } from "./api/client";

const pageSize = 50;

interface Page {
  key: string;
  sessions: SessionSummary[];
  nextOffset: number | null;
  error?: unknown;
}

export function useSessionPages(client: ScribermanClient | undefined, query: string, tag?: string) {
  const q = query.trim() || undefined;
  const key = JSON.stringify([q, tag]);
  const active = useRef<{ key: string; paging: boolean } | undefined>(undefined);
  const [page, setPage] = useState<Page>();
  const [paging, setPaging] = useState(false);

  useEffect(() => {
    if (!client) return;
    const run = { key, paging: false };
    active.current = run;
    setPage(undefined);
    setPaging(false);

    const timer = setTimeout(() => {
      void client.listSessions({ q, tag, limit: pageSize, offset: 0 }).then(
        ({ sessions }) => {
          if (active.current !== run) return;
          setPage({ key, sessions, nextOffset: sessions.length === pageSize ? pageSize : null });
        },
        (error: unknown) => {
          if (active.current === run) setPage({ key, sessions: [], nextOffset: null, error });
        },
      );
    }, 200);

    return () => {
      clearTimeout(timer);
      if (active.current === run) active.current = undefined;
    };
  }, [client, key, q, tag]);

  const current = page?.key === key ? page : undefined;

  async function loadMore() {
    const run = active.current;
    const offset = current?.nextOffset;
    if (!client || !run || run.key !== key || run.paging || offset == null) return;
    run.paging = true;
    setPaging(true);
    try {
      const { sessions } = await client.listSessions({ q, tag, limit: pageSize, offset });
      if (active.current !== run) return;
      setPage((previous) => {
        if (previous?.key !== key) return previous;
        const unique = new Map(previous.sessions.map((session) => [session.id, session]));
        for (const session of sessions) unique.set(session.id, session);
        return {
          key,
          sessions: [...unique.values()],
          nextOffset: sessions.length === pageSize ? offset + pageSize : null,
        };
      });
    } catch (error) {
      if (active.current === run) throw error;
    } finally {
      if (active.current === run) {
        run.paging = false;
        setPaging(false);
      }
    }
  }

  return {
    sessions: current?.sessions ?? [],
    isLoading: (client !== undefined && current === undefined) || paging,
    hasMore: current?.nextOffset != null && !paging,
    error: current?.error,
    loadMore,
  };
}
