import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const [tool, ...args] = process.argv.slice(2);
if (tool !== "vite" && tool !== "test")
  throw new Error("Expected vite or test.");

const env = { ...process.env };
for (const name of Object.keys(env)) {
  if (
    /^(VITE_)?PURPLESUITE_/i.test(name) ||
    /^(VITE_)?(HOSTED_DEMO|DEMO_ORIGIN|DEMO_PASSWORD|PERSISTENT_DATA_DIR|RAILWAY_VOLUME_MOUNT_PATH)$/i.test(
      name,
    ) ||
    (tool === "test" &&
      /^(NODE_ENV|SOURCE_MODE|DB_PATH|HOST|PORT)$/i.test(name))
  ) {
    delete env[name];
  }
}

if (tool === "test") {
  env.NODE_ENV = "test";
  env.SOURCE_MODE = "offline";
}

const command =
  tool === "vite"
    ? ["node_modules/vite/bin/vite.js", ...args]
    : ["--test", "test/**/*.test.ts", ...args];
const child = spawn(process.execPath, command, {
  cwd: fileURLToPath(new URL("../", import.meta.url)),
  env,
  stdio: "inherit",
});
child.once("error", () => {
  console.error(`Could not start ${tool}.`);
  process.exitCode = 1;
});
child.once("exit", (code) => {
  process.exitCode = code ?? 1;
});
