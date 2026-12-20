import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createWorkspaceSources,
  initializeSourceWorkspace,
} from "../src/application/workspace-sources.ts";
import { openDatabase } from "../src/db/database.ts";
import { sourceStore } from "../src/db/source-store.ts";
import { FIXTURE_KEYS } from "../src/sources/fixtures.ts";

const admin = {
  id: "fixture-admin",
  role: "admin" as const,
  managedTeamIds: [],
};
const at = "2026-06-15T12:00:00.000Z";

test("normal first Eval Instances sync at stage zero is a complete pair, replay-safe, and does not change Labs", async (t) => {
  const network = t.mock.method(globalThis, "fetch", () => {
    throw new Error("network_forbidden");
  });
  const db = openDatabase(":memory:", "offline");
  t.after(() => db.close());
  await initializeSourceWorkspace(db);
  const api = createWorkspaceSources(
    db,
    { sourceMode: "offline" },
    { now: () => at },
  );
  const povCount = db.prepare("SELECT COUNT(*) AS n FROM povs").get()?.n;
  const labs = () =>
    JSON.stringify({
      grants: db
        .prepare("SELECT * FROM labs_grants ORDER BY external_id")
        .all(),
      records: sourceStore(db).all("labs"),
    });
  const originalLabs = labs();
  const first = await api.sync(admin);
  assert.equal(first.revision, 0);
  assert.equal(first.requestCount, 1);
  assert.equal(first.instanceCount, 2);
  assert.equal(first.sources[2].attempt?.status, "succeeded");
  const grouped = api.povSources(admin, FIXTURE_KEYS.plannedPov).environments;
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].request.externalId, FIXTURE_KEYS.requests.planned);
  assert.deepEqual(grouped[0].instances.map((i) => i.platform).sort(), [
    "moveworks",
    "servicenow",
  ]);
  const identities = JSON.stringify(sourceStore(db).all("eval_instances"));
  for (let i = 0; i < 3; i++) {
    const next = await api.sync(admin);
    assert.equal(next.requestCount, 1);
    assert.equal(next.instanceCount, 2);
    assert.equal(next.sources[2].attempt?.added, 0);
    assert.equal(
      JSON.stringify(sourceStore(db).all("eval_instances")),
      identities,
    );
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM povs").get()?.n, povCount);
  assert.equal(labs(), originalLabs);
  await api.sync(admin, "labs");
  const afterLabs = labs();
  await api.sync(admin);
  assert.equal(labs(), afterLabs);
  assert.equal(network.mock.callCount(), 0);
});

test("normal sync completes an earlier one-member request without replacing accepted facts", async (t) => {
  const db = openDatabase(":memory:", "offline");
  t.after(() => db.close());
  await initializeSourceWorkspace(db);
  const api = createWorkspaceSources(
    db,
    { sourceMode: "offline" },
    { now: () => at },
  );
  const partial = await api.sync(admin, "eval_instances", "advance");
  assert.equal(partial.instanceCount, 1);
  const accepted = sourceStore(db).read({
    source: "eval_instances",
    externalId: FIXTURE_KEYS.members.serviceNow,
  });
  const completed = await api.sync(admin);
  assert.equal(completed.instanceCount, 2);
  assert.equal(completed.revision, 1);
  assert.deepEqual(
    sourceStore(db).read({
      source: "eval_instances",
      externalId: FIXTURE_KEYS.members.serviceNow,
    }),
    accepted,
  );
  assert.equal(
    api.povSources(admin, FIXTURE_KEYS.plannedPov).environments.length,
    1,
  );
});

test("in-process replacement injection stays retired and keeps its accepted request link through normal sync and restart", async (t) => {
  const db = openDatabase(":memory:", "offline");
  t.after(() => db.close());
  await initializeSourceWorkspace(db);
  let api = createWorkspaceSources(
    db,
    { sourceMode: "offline" },
    { now: () => at },
  );
  for (let i = 0; i < 3; i++)
    await api.sync(admin, "eval_instances", "advance");
  const labs = await api.sync(admin, "labs");
  assert.equal(labs.grantCount, 2);
  const labsRecords = JSON.stringify(sourceStore(db).all("labs"));
  const before = JSON.stringify(sourceStore(db).all("eval_instances"));
  const links = JSON.stringify(
    db
      .prepare(
        "SELECT * FROM environment_links ORDER BY source_system, external_id",
      )
      .all(),
  );
  const retired = sourceStore(db).read({
    source: "eval_instances",
    externalId: FIXTURE_KEYS.members.serviceNow,
  });
  assert.ok(retired?.kind === "eval_instance");
  assert.equal(retired.status, "retired");
  const replacement = sourceStore(db).read({
    source: "eval_instances",
    externalId: FIXTURE_KEYS.members.replacement,
  });
  assert.ok(replacement?.kind === "eval_instance");
  assert.equal(
    replacement.requestKey.externalId,
    retired.requestKey.externalId,
  );
  await initializeSourceWorkspace(db);
  api = createWorkspaceSources(
    db,
    { sourceMode: "offline" },
    { now: () => at },
  );
  for (let i = 0; i < 3; i++) await api.sync(admin);
  assert.equal((await api.sync(admin, "labs")).grantCount, 2);
  assert.equal(JSON.stringify(sourceStore(db).all("labs")), labsRecords);
  assert.equal(JSON.stringify(sourceStore(db).all("eval_instances")), before);
  assert.equal(
    JSON.stringify(
      db
        .prepare(
          "SELECT * FROM environment_links ORDER BY source_system, external_id",
        )
        .all(),
    ),
    links,
  );
  const instances = api.povSources(admin, FIXTURE_KEYS.plannedPov)
    .environments[0].instances;
  assert.equal(instances.length, 3);
  assert.equal(
    instances.find((i) => i.externalId === retired.key.externalId)?.status,
    "retired",
  );
  assert.ok(instances.some((i) => i.externalId === replacement.key.externalId));
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});
