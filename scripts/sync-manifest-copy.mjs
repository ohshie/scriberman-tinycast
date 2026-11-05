import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";

const manifestPath = new URL("../package.json", import.meta.url);
const copyPath = new URL("../src/copy.json", import.meta.url);
const [manifestText, copyText] = await Promise.all([
  readFile(manifestPath, "utf8"),
  readFile(copyPath, "utf8"),
]);
const manifest = JSON.parse(manifestText);
const copy = JSON.parse(copyText);

function applyCopy(entries, labels) {
  return entries.map((entry) => {
    assert.ok(Object.hasOwn(labels, entry.name), `Missing manifest copy for ${entry.name}.`);
    return { ...entry, ...labels[entry.name] };
  });
}

const synced = {
  ...manifest,
  ...copy.extension,
  commands: applyCopy(manifest.commands, copy.commands),
  preferences: applyCopy(manifest.preferences, copy.preferences),
};

if (process.argv.includes("--check")) {
  assert.deepEqual(manifest, synced, "Run npm run sync-copy after editing manifest copy in src/copy.json.");
} else {
  await writeFile(manifestPath, JSON.stringify(synced, null, 2) + "\n");
}
