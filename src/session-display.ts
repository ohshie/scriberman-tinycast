import type { SessionSummary } from "./api/client";
import { strings } from "./strings";

export function sessionDate(session: SessionSummary): string {
  return new Date(session.createdAt).toLocaleString();
}

export function sessionAccessories(session: SessionSummary): { text: string }[] {
  const seconds = Math.max(0, Math.floor(session.duration));
  const minutes = Math.floor(seconds / 60);
  const tail = String(seconds % 60).padStart(2, "0");
  const duration = minutes < 60
    ? `${minutes}:${tail}`
    : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${tail}`;
  const labels: Record<string, string> = strings.sessions.status;
  const status = Object.hasOwn(labels, session.status) ? labels[session.status] : session.status;
  const tags = session.tags.map(({ name }) => name).join(", ");
  return [duration, status, tags].filter(Boolean).map((text) => ({ text }));
}
