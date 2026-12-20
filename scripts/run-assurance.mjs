import { spawnSync } from "node:child_process";
import { join } from "node:path";

const {
  ASSURANCE_HOME: home,
  ASSURANCE_EVIDENCE: evidence,
  GITHUB_WORKSPACE: workspace,
  FACTORY_API_KEY: key,
  PATH,
} = process.env;
if (!home || !evidence || !workspace || !key?.trim() || !PATH) {
  console.error("Assurance inputs or restricted credential not configured.");
  process.exit(1);
}

const run = spawnSync(
  "/usr/local/libexec/pov-assurance-guard",
  [
    "run",
    "--",
    join(workspace, "tools/assurance-cli/node_modules/.bin/droid"),
    "exec",
    "--no-cloud-sync",
    "--no-telemetry",
    "--require-folder-trust",
    "--only-tools",
    "Read,Glob,Grep",
    "--output-format",
    "json",
    "--cwd",
    evidence,
    "--settings",
    join(home, "settings.json"),
    "--file",
    join(evidence, "prompt.md"),
  ],
  {
    cwd: evidence,
    // The key is inherited through the environment, never put in command arguments.
    env: {
      PATH,
      HOME: home,
      TMPDIR: home,
      FACTORY_API_KEY: key,
      FACTORY_DROID_AUTO_UPDATE_ENABLED: "false",
      FACTORY_DISABLE_KEYRING: "true",
    },
    stdio: ["ignore", "inherit", "inherit"],
  },
);
process.exitCode = run.status ?? 1;
