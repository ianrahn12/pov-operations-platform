import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  compactDemoPovIds,
  setupCompactDemo,
} from "../src/application/demo-setup.ts";
import { createRegistry } from "../src/application/registry.ts";
import {
  createWorkspaceSources,
  initializeSourceWorkspace,
} from "../src/application/workspace-sources.ts";
import { workspaceResetConfirmation } from "../src/contracts/source-workspace.ts";
import { openDatabase } from "../src/db/database.ts";
import { demoSetupStore } from "../src/db/demo-setup-store.ts";
import { fixturePersonaDirectory } from "../src/db/fixture-seed.ts";
import { registryStore } from "../src/db/registry-store.ts";
import { verifyDemoHostedStorage } from "../src/demo/hosted-storage.ts";
import { runDemoSetup } from "../src/demo/runtime.ts";
import { demoBuildVersion } from "../src/demo/version.ts";

const now = "2026-11-18T12:00:00.000Z";
const options = {
  sourceMode: "offline",
  consent: true,
  build: demoBuildVersion,
  now,
};
const admin = {
  id: "fixture-admin",
  role: "admin" as const,
  managedTeamIds: [],
};
async function baseline(path = ":memory:") {
  const db = openDatabase(path, "offline");
  await initializeSourceWorkspace(db);
  return db;
}

test("compact setup uses normal cohorts, labels and immutable replay without network", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => {
    throw new Error("provider_call_forbidden");
  });
  const db = await baseline();
  t.after(() => db.close());
  const store = demoSetupStore(db);
  const beforeCommercial = db
    .prepare(
      "SELECT id, stage, value_cents, closed_on FROM opportunities ORDER BY id",
    )
    .all();
  const first = await setupCompactDemo(db, options);
  assert.equal(first.status, "prepared");
  assert.equal(
    first.metrics.find((row) => row.id === "technical_rate")?.value,
    0.75,
  );
  assert.equal(
    first.metrics.find((row) => row.id === "conversion")?.value,
    0.5,
  );
  assert.equal(first.metrics.find((row) => row.id === "effort")?.value, 840);
  assert.equal(first.effortEntryIds.length, 6);
  assert.deepEqual(
    first.cohorts.active,
    [compactDemoPovIds.atRisk, compactDemoPovIds.healthy].sort(),
  );
  assert.ok(
    db
      .prepare("SELECT name FROM povs")
      .all()
      .every(
        (row) => !/Compact demo|Dispatch|Observatory/.test(String(row.name)),
      ),
  );
  assert.deepEqual(
    db
      .prepare(
        "SELECT id, stage, value_cents, closed_on FROM opportunities ORDER BY id",
      )
      .all(),
    beforeCommercial,
  );
  const snapshot = store.snapshot();
  const totalChanges = db
    .prepare("SELECT total_changes() AS total")
    .get()?.total;
  const replay = await setupCompactDemo(db, options);
  assert.equal(replay.status, "unchanged");
  assert.deepEqual(replay.effortEntryIds, first.effortEntryIds);
  assert.equal(store.snapshot(), snapshot);
  assert.equal(
    db.prepare("SELECT total_changes() AS total").get()?.total,
    totalChanges,
  );
  assert.equal(fetch.mock.calls.length, 0);
});

test("use case refuses consent, mode, version and modified baselines without writes", async (t) => {
  const db = await baseline();
  t.after(() => db.close());
  const guard = demoSetupStore(db);
  const original = guard.snapshot();
  for (const invalid of [
    { ...options, consent: false },
    { ...options, sourceMode: "hybrid" },
    { ...options, build: { ...demoBuildVersion, demoSetupVersion: "other" } },
  ]) {
    await assert.rejects(setupCompactDemo(db, invalid));
    assert.equal(guard.snapshot(), original);
  }
  const riley = fixturePersonaDirectory(db).find("fixture-se")?.actor;
  assert.ok(riley);
  createRegistry(registryStore(db), {
    sourceMode: "offline",
    now: () => now,
  }).assign(
    admin,
    compactDemoPovIds.healthy,
    riley.id,
    "fixture-team-dispatch",
  );
  const edited = guard.snapshot();
  await assert.rejects(
    setupCompactDemo(db, options),
    /neither the fixed baseline/,
  );
  assert.equal(guard.snapshot(), edited);
  assert.equal(guard.marker(), null);
});

test("same setup refuses later edits, incompatible markers and aged dates", async (t) => {
  const db = await baseline();
  t.after(() => db.close());
  await setupCompactDemo(db, options);
  const guard = demoSetupStore(db);
  const checkpoint = guard.marker() as {
    version: string;
    snapshot: string;
    preparedOn: string;
  };
  await assert.rejects(
    setupCompactDemo(db, { ...options, now: "2026-11-25T12:00:00.000Z" }),
    /aged/,
  );
  assert.deepEqual(guard.marker(), checkpoint);
  guard.save({ ...checkpoint, version: "different-setup" });
  await assert.rejects(setupCompactDemo(db, options), /neither/);
  guard.save(checkpoint);
  const riley = fixturePersonaDirectory(db).find("fixture-se")?.actor;
  assert.ok(riley);
  createRegistry(registryStore(db), {
    sourceMode: "offline",
    now: () => now,
  }).risk(riley, compactDemoPovIds.healthy, "Do not overwrite this follow-up.");
  const changed = guard.snapshot();
  await assert.rejects(setupCompactDemo(db, options), /neither/);
  assert.equal(guard.snapshot(), changed);
});

test("confirmed normal admin reset clears checkpoint, restores fixed baseline, then permits setup", async (t) => {
  const db = await baseline();
  t.after(() => db.close());
  const guard = demoSetupStore(db);
  const baselineState = guard.snapshot();
  await setupCompactDemo(db, options);
  const api = createWorkspaceSources(
    db,
    { sourceMode: "offline" },
    { now: () => now },
  );
  await assert.rejects(api.reset(admin, "not confirmed"));
  assert.notEqual(guard.marker(), null);
  await api.reset(admin, workspaceResetConfirmation);
  assert.equal(guard.marker(), null);
  assert.equal(guard.snapshot(), baselineState);
  assert.equal((await setupCompactDemo(db, options)).status, "prepared");
});

test("runtime guards reject before creating or changing the configured database", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "demo-runtime-guards-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "workspace.sqlite");
  const manifest = pathToFileURL(join(dir, "demo-build.json"));
  writeFileSync(manifest, JSON.stringify(demoBuildVersion));
  const environment = { SOURCE_MODE: "offline", DB_PATH: path };
  for (const [env, args] of [
    [{ ...environment, SOURCE_MODE: "hybrid" }, ["--confirm-disposable"]],
    [environment, []],
    [environment, ["--confirm-disposable", "--reset"]],
    [{ ...environment, DB_PATH: "relative.sqlite" }, ["--confirm-disposable"]],
    [environment, ["--confirm-disposable"]],
  ] as const)
    await assert.rejects(runDemoSetup(env, args, manifest));
  assert.equal(existsSync(path), false);
  const db = await baseline(path);
  const original = demoSetupStore(db).snapshot();
  writeFileSync(manifest, JSON.stringify({ ...demoBuildVersion, format: 2 }));
  await assert.rejects(
    runDemoSetup(environment, ["--confirm-disposable"], manifest),
    /version/,
  );
  writeFileSync(manifest, JSON.stringify(demoBuildVersion));
  writeFileSync(`${path}.demo-setup.lock`, "another setup");
  await assert.rejects(
    runDemoSetup(environment, ["--confirm-disposable"], manifest),
    /Another demo setup/,
  );
  assert.equal(demoSetupStore(db).snapshot(), original);
  db.close();
});

test("hosted hints cannot silently bypass the composed persistent-storage validator", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "demo-hosted-seam-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "db.sqlite");
  await verifyDemoHostedStorage({ SOURCE_MODE: "offline" }, "/unused.sqlite");
  await assert.rejects(
    verifyDemoHostedStorage(
      { HOSTED_DEMO: "false", RAILWAY_VOLUME_MOUNT_PATH: "/data" },
      "/data/db.sqlite",
    ),
    /HOSTED_DEMO=true/,
  );
  // An uncomposed guard and a merely existing, unmounted directory must both fail closed.
  await assert.rejects(
    verifyDemoHostedStorage(
      {
        SOURCE_MODE: "offline",
        HOSTED_DEMO: "true",
        DEMO_ORIGIN: "https://demo.example.test",
        DEMO_PASSWORD: "a".repeat(40),
        PERSISTENT_DATA_DIR: dir,
        RAILWAY_VOLUME_MOUNT_PATH: dir,
        DB_PATH: path,
      },
      path,
    ),
    /could not be verified/,
  );
  const manifest = pathToFileURL(join(dir, "manifest.json"));
  writeFileSync(manifest, JSON.stringify(demoBuildVersion));
  let invoked = false;
  await assert.rejects(
    runDemoSetup(
      { SOURCE_MODE: "offline", DB_PATH: path },
      ["--confirm-disposable"],
      manifest,
      async (_environment, databasePath) => {
        invoked = true;
        assert.equal(databasePath, path);
        throw new Error("mount_rejected");
      },
    ),
    /mount_rejected/,
  );
  assert.equal(invoked, true);
  assert.equal(existsSync(path), false);
});

test("persisted schema, database mode and changed CRM facts are refused without domain writes", async (t) => {
  const db = await baseline();
  t.after(() => db.close());
  const guard = demoSetupStore(db);
  db.exec("PRAGMA user_version = 6");
  await assert.rejects(setupCompactDemo(db, options), /mode or schema/);
  db.exec("PRAGMA user_version = 5");
  db.exec("UPDATE app_metadata SET value='hybrid' WHERE key='source_mode'");
  await assert.rejects(setupCompactDemo(db, options), /mode or schema/);
  db.exec("UPDATE app_metadata SET value='offline' WHERE key='source_mode'");
  db.exec("UPDATE opportunities SET value_cents=1 WHERE id='fixture-opp-kite'");
  const changed = guard.snapshot();
  await assert.rejects(setupCompactDemo(db, options), /neither/);
  assert.equal(guard.snapshot(), changed);
  assert.equal(guard.marker(), null);
});

test("runtime operates on configured initialized database with no Git lookup", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "demo-runtime-real-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "db.sqlite");
  const manifest = pathToFileURL(join(dir, "manifest.json"));
  writeFileSync(manifest, JSON.stringify(demoBuildVersion));
  (await baseline(path)).close();
  const environment = { SOURCE_MODE: "offline", DB_PATH: path };
  assert.equal(
    (await runDemoSetup(environment, ["--confirm-disposable"], manifest))
      .status,
    "prepared",
  );
  assert.equal(
    (await runDemoSetup(environment, ["--confirm-disposable"], manifest))
      .status,
    "unchanged",
  );
  assert.equal(existsSync(`${path}.demo-setup.lock`), false);
});

test("CLI rejects missing consent with a sanitized error and no database", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "demo-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "db.sqlite");
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("../scripts/demo-setup.mjs", import.meta.url))],
    {
      cwd: dir,
      env: { ...process.env, SOURCE_MODE: "offline", DB_PATH: path },
      encoding: "utf8",
    },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--confirm-disposable/);
  assert.doesNotMatch(result.stderr, /at runDemoSetup|at file:/);
  assert.equal(existsSync(path), false);
});
