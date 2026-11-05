import { copyFile, cp, readFile, stat } from "node:fs/promises";
import path from "node:path";

// ray build -e dist writes built commands into dist. Tinycast also needs the manifest.
const manifest = JSON.parse(await readFile("package.json", "utf8"));
await copyFile("package.json", "dist/package.json");
await cp("assets", "dist/assets", { recursive: true });
for (const command of manifest.commands) {
  const entry = path.join("dist", `${command.name}.js`);
  if (!(await stat(entry)).isFile()) throw new Error(`Missing built command: ${entry}`);
}
console.log(`Tinycast install folder: ${path.resolve("dist")} (${manifest.commands.length} commands)`);
