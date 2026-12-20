import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { demoBuildVersion } from "../src/demo/version.ts";

const directory = new URL("../dist/", import.meta.url);
const manifest = new URL("demo-build.json", directory);
rmSync(manifest, { force: true });
const build = spawnSync(
  process.execPath,
  [
    fileURLToPath(new URL("./run-scaffold-tool.mjs", import.meta.url)),
    "vite",
    "build",
    ...process.argv.slice(2),
  ],
  { stdio: "inherit" },
);
if (build.status !== 0) {
  process.exitCode = build.status ?? 1;
} else {
  mkdirSync(directory, { recursive: true });
  writeFileSync(manifest, `${JSON.stringify(demoBuildVersion)}\n`);
}
