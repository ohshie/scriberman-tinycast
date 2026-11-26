import assert from "node:assert/strict";
import { test } from "node:test";
import copy from "../src/copy.json";
import manifest from "../package.json";

test("every command in src/copy.json has a manifest entry, and every manifest entry has copy", () => {
  const copied = Object.keys(copy.commands).sort();
  const registered = manifest.commands.map((entry) => entry.name).sort();
  assert.deepEqual(registered, copied);
});
