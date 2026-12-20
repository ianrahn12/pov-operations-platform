import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  unlinkSync,
} from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  HybridSetupError,
  importHybridMappings,
} from "../application/hybrid-mappings.ts";
import {
  hybridPopulationVersion,
  populateHybridWorkspace,
} from "../application/hybrid-population.ts";
import {
  verifyDemoHostedStorage,
  type DemoHostedStorageCheck,
} from "../demo/hosted-storage.ts";
import { matchesDemoBuild } from "../demo/version.ts";

export async function runHybridSetup(
  environment: NodeJS.ProcessEnv,
  args: readonly string[],
  buildUrl = new URL("../../dist/demo-build.json", import.meta.url),
  mappingUrl = new URL("../../config/hybrid-staffing.json", import.meta.url),
  hostedStorage: DemoHostedStorageCheck = verifyDemoHostedStorage,
) {
  if (environment.SOURCE_MODE !== "hybrid")
    throw new HybridSetupError(
      "Hybrid setup requires explicit SOURCE_MODE=hybrid. Offline is refused.",
    );
  const [command, confirmation, actorFlag] = args;
  if (
    args.length !== 3 ||
    !actorFlag?.startsWith("--actor-id=") ||
    actorFlag.length <= 11 ||
    !(
      (command === "mappings" && confirmation === "--confirm-approved") ||
      (command === "populate" && confirmation === "--confirm-synthetic")
    )
  )
    throw new HybridSetupError(
      "Use mappings --confirm-approved or populate --confirm-synthetic, followed by --actor-id=<existing-admin-id>. Run in a maintenance window.",
    );
  const target = environment.DB_PATH;
  if (!target || !isAbsolute(target) || /[\0\r\n]/.test(target))
    throw new HybridSetupError(
      "An explicit absolute DB_PATH is required; no default or dotenv target is used.",
    );
  let build: unknown;
  try {
    build = JSON.parse(readFileSync(buildUrl, "utf8"));
  } catch {
    throw new HybridSetupError(
      "Build metadata is unavailable. Build this version before Hybrid setup.",
    );
  }
  if (
    !matchesDemoBuild(build) ||
    (build as { hybridSetupVersion?: unknown }).hybridSetupVersion !==
      hybridPopulationVersion
  )
    throw new HybridSetupError(
      "Build metadata is incompatible. Rebuild this version before Hybrid setup.",
    );
  const path = resolve(target);
  try {
    await hostedStorage(environment, path);
  } catch {
    throw new HybridSetupError(
      "Hosted configuration or mounted persistent storage could not be verified.",
    );
  }
  if (!existsSync(path))
    throw new HybridSetupError(
      "DB_PATH must already contain an initialized Hybrid workspace.",
    );
  const lockPath = `${path}.hybrid-setup.lock`;
  let lock: number;
  try {
    lock = openSync(lockPath, "wx");
  } catch {
    throw new HybridSetupError(
      "Another Hybrid setup may be running. Do not remove an active lock.",
    );
  }
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(path);
    db.exec(
      "PRAGMA foreign_keys=ON; PRAGMA recursive_triggers=ON; PRAGMA busy_timeout=3000;",
    );
    const actor = {
      id: actorFlag.slice(11),
      role: "admin" as const,
      managedTeamIds: [],
    };
    const options = { sourceMode: "hybrid", consent: true };
    if (command === "populate")
      return populateHybridWorkspace(db, actor, options);
    let set: unknown;
    try {
      set = JSON.parse(readFileSync(mappingUrl, "utf8"));
    } catch {
      throw new HybridSetupError(
        "The reviewed repository mapping manifest could not be read.",
      );
    }
    return importHybridMappings(db, actor, set, options);
  } finally {
    db?.close();
    closeSync(lock);
    unlinkSync(lockPath);
  }
}
