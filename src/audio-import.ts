import { basename } from "path";
import type { ScribermanClient } from "./api/client";
import { strings } from "./strings";

const maximumBytes = 200_000_000;

interface AudioFileAccess {
  stat(path: string): Promise<{ size: number; isFile(): boolean }>;
  readFile(path: string): Promise<Uint8Array>;
}

export async function importAudioFile(client: ScribermanClient, path: string, files: AudioFileAccess) {
  const copy = strings.audioImport;
  const metadata = await files.stat(path).catch(() => { throw new Error(copy.fileReadFailed); });
  if (!metadata.isFile()) throw new Error(copy.fileReadFailed);
  if (metadata.size > maximumBytes) throw new Error(copy.fileTooLarge);
  const bytes = await files.readFile(path).catch(() => { throw new Error(copy.fileReadFailed); });
  if (bytes.byteLength > maximumBytes) throw new Error(copy.fileTooLarge);
  return client.importAudio(basename(path), bytes);
}
