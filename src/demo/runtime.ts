import {
  existsSync,
  openSync,
  closeSync,
  readFileSync,
  unlinkSync,
} from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setupCompactDemo, DemoSetupError } from "../application/demo-setup.ts";
import { matchesDemoBuild } from "./version.ts";
import {
  verifyDemoHostedStorage,
  type DemoHostedStorageCheck,
} from "./hosted-storage.ts";

export async function runDemoSetup(
  environment: NodeJS.ProcessEnv,
  args: readonly string[],
  manifest: URL = new URL("../../dist/demo-build.json", import.meta.url),
  hostedStorage: DemoHostedStorageCheck = verifyDemoHostedStorage,
) {
  if (environment.SOURCE_MODE !== "offline")
    throw new DemoSetupError(
      "Demo setup requires explicit SOURCE_MODE=offline.",
    );
  if (args.length !== 1 || args[0] !== "--confirm-disposable")
    throw new DemoSetupError(
      "Demo setup requires --confirm-disposable and a maintenance window with no concurrent workspace edits.",
    );
  const target = environment.DB_PATH;
  if (!target || !isAbsolute(target) || /[\0\r\n]/.test(target))
    throw new DemoSetupError(
      "Demo setup requires an explicit absolute DB_PATH; no default or dotenv target is used.",
    );
  let build: unknown;
  try {
    build = JSON.parse(readFileSync(manifest, "utf8"));
  } catch {
    throw new DemoSetupError(
      "Build version unavailable. Run npm run build before demo setup.",
    );
  }
  if (!matchesDemoBuild(build))
    throw new DemoSetupError(
      "Build version does not match this demo setup. Rebuild the deployed application.",
    );
  const path = resolve(target);
  await hostedStorage(environment, path);
  if (!existsSync(path))
    throw new DemoSetupError(
      "DB_PATH must already contain the application's initialized fixed Offline baseline.",
    );
  const lockPath = `${path}.demo-setup.lock`;
  let lock: number;
  try {
    lock = openSync(lockPath, "wx");
  } catch {
    throw new DemoSetupError(
      "Another demo setup may be running. Do not remove its lock while it is active.",
    );
  }
  let database: DatabaseSync | undefined;
  try {
    database = new DatabaseSync(path);
    database.exec(
      "PRAGMA foreign_keys=ON; PRAGMA recursive_triggers=ON; PRAGMA busy_timeout=3000;",
    );
    return await setupCompactDemo(database, {
      sourceMode: environment.SOURCE_MODE,
      consent: true,
      build,
    });
  } finally {
    database?.close();
    closeSync(lock);
    unlinkSync(lockPath);
  }
}
