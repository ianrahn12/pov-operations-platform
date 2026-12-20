import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express, { type ErrorRequestHandler } from "express";
import { WorkspaceError } from "../src/application/registry.ts";
import {
  createWorkspaceSources,
  initializeSourceWorkspace,
} from "../src/application/workspace-sources.ts";
import type { Actor } from "../src/authorization/policy.ts";
import { workspaceResetConfirmation } from "../src/contracts/source-workspace.ts";
import type {
  EvalInstance,
  EvalRequest,
  SourceBatch,
  SourceRecord,
} from "../src/contracts/sources.ts";
import { openDatabase } from "../src/db/database.ts";
import { fixturePersonaDirectory } from "../src/db/fixture-seed.ts";
import { registryStore } from "../src/db/registry-store.ts";
import { readPovSourceRequirements } from "../src/db/source-requirements.ts";
import {
  createFixtureSourceAdapters,
  FIXTURE_KEYS,
} from "../src/sources/fixtures.ts";
import { PurpleReadError } from "../src/sources/purple/index.ts";
import { createPersonaSessions } from "../src/web/persona-session.ts";
import { sourcesRouter } from "../src/web/sources.ts";

const admin: Actor = { id: "fixture-admin", role: "admin", managedTeamIds: [] };
const manager: Actor = {
  id: "fixture-manager",
  role: "manager",
  managedTeamIds: ["fixture-team-dispatch"],
};
const at = "2026-06-15T12:00:00.000Z";

test("fixture stages keep one grouped POV, retain replacements and use individual Labs access IDs", async (t) => {
  const db = openDatabase(":memory:", "offline");
  t.after(() => db.close());
  await initializeSourceWorkspace(db);
  const api = createWorkspaceSources(
    db,
    { sourceMode: "offline" },
    { now: () => at },
  );
  const povId = FIXTURE_KEYS.plannedPov;
  assert.equal(readPovSourceRequirements(db, povId)?.complete, true);
  const first = await api.sync(admin, "eval_instances", "advance");
  assert.equal(first.requestCount, 1);
  assert.equal(first.instanceCount, 1);
  db.prepare("UPDATE povs SET lifecycle = 'active' WHERE id = ?").run(povId);
  assert.deepEqual(readPovSourceRequirements(db, povId)?.missing, [
    "moveworks",
  ]);
  const second = await api.sync(admin, "eval_instances", "advance");
  assert.equal(second.instanceCount, 2);
  assert.deepEqual(readPovSourceRequirements(db, povId)?.missing, []);
  const registry = registryStore(db);
  assert.equal(registry.healthInputs(povId)?.reconciliation, "complete");
  db.prepare(
    "UPDATE eval_instances SET status = 'retired' WHERE external_id = ?",
  ).run(FIXTURE_KEYS.members.moveworks);
  assert.deepEqual(api.povSources(manager, povId).requirements.missing, [
    "moveworks",
  ]);
  assert.equal(registry.healthInputs(povId)?.reconciliation, "incomplete");
  db.prepare(
    "UPDATE eval_instances SET status = 'provisioned' WHERE external_id = ?",
  ).run(FIXTURE_KEYS.members.moveworks);
  const third = await api.sync(admin, "eval_instances", "advance");
  assert.equal(third.requestCount, 2);
  assert.equal(third.instanceCount, 3);
  assert.equal(
    third.issues.find(
      (row) => row.externalId === FIXTURE_KEYS.requests.unmatched,
    )?.kind,
    "unmatched",
  );
  const groups = api.povSources(manager, povId).environments;
  assert.equal(groups.length, 1);
  assert.deepEqual(
    new Set(groups[0]?.instances.map((row) => row.externalId)),
    new Set(Object.values(FIXTURE_KEYS.members)),
  );
  assert.equal(
    groups[0]?.instances.find(
      (row) => row.externalId === FIXTURE_KEYS.members.serviceNow,
    )?.status,
    "retired",
  );
  const labs = await api.sync(admin, "labs");
  assert.equal(labs.grantCount, 2);
  const links = db
    .prepare(`
    SELECT g.external_id AS id, g.sandbox_reference AS sandbox, l.pov_id AS povId, p.lifecycle
    FROM labs_grants g JOIN environment_links l ON l.external_id = g.external_id AND l.source_system = 'labs'
    JOIN povs p ON p.id = l.pov_id ORDER BY id
  `)
    .all();
  assert.deepEqual(
    links.map((row) => row.id),
    Object.values(FIXTURE_KEYS.grants),
  );
  assert.equal(new Set(links.map((row) => row.sandbox)).size, 1);
  assert.equal(new Set(links.map((row) => row.povId)).size, 2);
  assert.ok(links.every((row) => row.lifecycle === "planned"));
  assert.equal(
    db
      .prepare(
        "SELECT COUNT(*) AS count FROM pov_products WHERE product_id = 'moveworks'",
      )
      .get()?.count,
    3,
  );
  const events = db
    .prepare("SELECT COUNT(*) AS count FROM activity_events")
    .get()?.count;
  const replay = await api.sync(admin, "eval_instances", "replay");
  assert.equal(
    replay.sources.find(({ source }) => source === "eval_instances")?.attempt
      ?.added,
    0,
  );
  assert.equal(replay.issues[0]?.id, third.issues[0]?.id);
  await api.sync(admin, "labs");
  assert.equal(
    db.prepare("SELECT COUNT(*) AS count FROM activity_events").get()?.count,
    events,
  );
  await api.reset(admin, workspaceResetConfirmation);
  const reset = api.status(admin);
  assert.deepEqual(
    [reset.revision, reset.requestCount, reset.instanceCount, reset.grantCount],
    [0, 0, 0, 0],
  );
  assert.equal(
    db
      .prepare("SELECT COUNT(*) AS count FROM povs WHERE lifecycle = 'planned'")
      .get()?.count,
    1,
  );
});

test("record conflicts preserve known facts, and incomplete acceptance preserves the attempt checkpoint", async (t) => {
  const db = openDatabase(":memory:", "offline");
  t.after(() => db.close());
  await initializeSourceWorkspace(db);
  let tick = 0;
  const now = () => `2026-06-15T12:00:${String(++tick).padStart(2, "0")}.000Z`;
  const first =
    await createFixtureSourceAdapters("servicenow").evalInstances.pull();
  let batch: SourceBatch<EvalRequest | EvalInstance> = {
    ...first,
    nextCheckpoint: "known",
  };
  let seenCheckpoint: string | undefined;
  let incomplete = false;
  const source = createWorkspaceSources(
    db,
    { sourceMode: "offline" },
    {
      now,
      adapters: {
        eval_instances: {
          source: "eval_instances",
          async pull(checkpoint) {
            seenCheckpoint = checkpoint;
            if (incomplete) throw new PurpleReadError("incomplete_pull");
            return batch;
          },
        },
      },
    },
  );
  await source.sync(admin, "eval_instances", "replay");
  const evalStatus = () => {
    const result = source
      .status(admin)
      .sources.find((row) => row.source === "eval_instances");
    assert.ok(result);
    return result;
  };
  const before = evalStatus().lastSuccessfulSyncAt;
  const fixtureMember = first.records.find(
    (record) => record.kind === "eval_instance",
  );
  assert.ok(fixtureMember);
  incomplete = true;
  await source.sync(admin, "eval_instances", "advance");
  assert.equal(seenCheckpoint, "known");
  assert.equal(evalStatus().attempt?.status, "failed");
  assert.equal(evalStatus().lastSuccessfulSyncAt, before);
  assert.equal(evalStatus().stale, true);
  assert.equal(source.status(admin).revision, 0);
  incomplete = false;
  batch = {
    records: [{ ...fixtureMember, platform: "moveworks", status: "retired" }],
  };
  await source.sync(admin, "eval_instances", "replay");
  assert.equal(evalStatus().attempt?.conflicting, 1);
  assert.equal(
    source.povSources(manager, FIXTURE_KEYS.plannedPov).environments[0]
      ?.instances[0]?.platform,
    "servicenow",
  );
  assert.equal(
    source.povSources(manager, FIXTURE_KEYS.plannedPov).status,
    "conflict",
  );
  const last = evalStatus().lastSuccessfulSyncAt;
  const badDate = {
    ...fixtureMember,
    provisionedOn: "not-a-date",
    status: "broken",
  };
  const originalRequest = first.records.find(
    (record) => record.kind === "eval_request",
  );
  assert.ok(originalRequest);
  batch = {
    records: [{ ...originalRequest, status: "changed" }, badDate],
    nextCheckpoint: "failed-write",
  };
  await source.sync(admin, "eval_instances", "replay");
  assert.equal(evalStatus().attempt?.status, "failed");
  assert.equal(evalStatus().lastSuccessfulSyncAt, last);
  assert.equal(
    source.povSources(manager, FIXTURE_KEYS.plannedPov).environments[0]?.request
      .status,
    "requested",
  );
  assert.equal(
    db
      .prepare(
        "SELECT checkpoint FROM source_sync_state WHERE source_system = 'eval_instances'",
      )
      .get()?.checkpoint,
    "known",
  );
});

test("Pages resolves only exact, unambiguous CRM refs and preserves previous plan on conflict", async (t) => {
  const db = openDatabase(":memory:", "offline");
  t.after(() => db.close());
  await initializeSourceWorkspace(db);
  const { records } = await createFixtureSourceAdapters().pages.pull();
  const canonical = records[0];
  assert.ok(canonical);
  const pages = [
    ...records,
    {
      ...canonical,
      key: { source: "purple_pages" as const, externalId: "conflicting-plan" },
      relationship: {
        ...canonical.relationship,
        opportunityId: FIXTURE_KEYS.opportunities.won,
      },
    },
  ];
  const source = createWorkspaceSources(
    db,
    { sourceMode: "offline" },
    {
      now: () => at,
      adapters: {
        purple_pages: {
          source: "purple_pages",
          async pull() {
            return { records: pages };
          },
        },
      },
    },
  );
  const result = await source.sync(admin, "purple_pages");
  assert.equal(result.issues.length, 2);
  const readLink = (id: string) =>
    db
      .prepare(
        "SELECT opportunity_id, pov_id FROM plan_links WHERE external_id = ?",
      )
      .get(id);
  assert.equal(readLink("conflicting-plan"), undefined);
  assert.equal(readLink(FIXTURE_KEYS.plans.ambiguous), undefined);
  assert.equal(readLink(FIXTURE_KEYS.plans.namesOnly)?.pov_id, null);
  assert.equal(
    readLink(FIXTURE_KEYS.plans.namesOnly)?.opportunity_id,
    FIXTURE_KEYS.opportunities.won,
  );
  pages[0] = {
    ...canonical,
    scope: "Conflicting scope",
    relationship: { ...canonical.relationship, accountName: "Incorrect" },
  };
  await source.sync(admin, "purple_pages");
  const plan = source.povSources(manager, FIXTURE_KEYS.plannedPov).plans[0];
  assert.equal(plan?.scope, canonical.scope);
  assert.equal(
    readLink(FIXTURE_KEYS.plans.planned)?.pov_id,
    FIXTURE_KEYS.plannedPov,
  );
  assert.equal(
    db
      .prepare("SELECT scope FROM povs WHERE id = ?")
      .get(FIXTURE_KEYS.plannedPov)?.scope,
    canonical.scope,
  );
});

test("scoped Sources HTTP enforces roles and confirmation, preserves unlink on replay, then restores baseline", async (t) => {
  const db = openDatabase(":memory:", "offline");
  await initializeSourceWorkspace(db);
  const sources = createWorkspaceSources(
    db,
    { sourceMode: "offline" },
    { now: () => at },
  );
  const sessions = createPersonaSessions(fixturePersonaDirectory(db), {
    workspaceAllowed: () => true,
    secureCookies: false,
  });
  const app = express();
  app.use(
    "/api",
    sessions.router,
    sourcesRouter(sources, (request) => {
      const actor = sessions.actor(request);
      if (!actor) throw new WorkspaceError(401, "persona_required");
      return actor;
    }),
  );
  const errors: ErrorRequestHandler = (error, _request, response, _next) => {
    response
      .status(error instanceof WorkspaceError ? error.status : 500)
      .json({ error: error.code });
  };
  app.use(errors);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  let cookie = "";
  async function call(path: string, expected: number, body?: object) {
    const response = await fetch(`${base}/api${path}`, {
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      ...(body && { method: "POST", body: JSON.stringify(body) }),
    });
    assert.equal(response.status, expected, path);
    if (path === "/session")
      cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
    return response.json();
  }
  const sync = "/integrations/eval-instances/sync";
  const pov = `/povs/${FIXTURE_KEYS.plannedPov}`;
  const edit = `${pov}/sources/eval_instances/${FIXTURE_KEYS.requests.planned}`;
  await call("/integrations", 401);
  await call("/session", 200, { personaId: "fixture-admin" });
  await call(sync, 400, { action: "advance" });
  await call(sync, 400, { action: "replay" });
  await call(sync, 200, { action: "sync" });
  await call("/settings/reset", 400, { confirmation: "reset" });
  await call("/session", 200, { personaId: "fixture-executive" });
  await call("/integrations", 403);
  await call("/settings/reset", 403, {
    confirmation: workspaceResetConfirmation,
  });
  await call(`${pov}/sources`, 200);
  await call(edit, 403, {
    disposition: "unlink",
    reason: "Incorrect eval request",
  });
  await call("/session", 200, { personaId: "fixture-manager" });
  await call(edit, 200, {
    disposition: "unlink",
    reason: "Incorrect eval request",
  });
  assert.equal((await call(`${pov}/sources`, 200)).environments.length, 0);
  await call("/session", 200, { personaId: "fixture-admin" });
  await call(sync, 200, { action: "sync" });
  assert.equal((await call(`${pov}/sources`, 200)).environments.length, 0);
  const reset = await call("/settings/reset", 200, {
    confirmation: workspaceResetConfirmation,
  });
  assert.equal(reset.revision, 0);
  assert.equal((await call(sync, 200, {})).instanceCount, 2);
});

test("mocked Hybrid uses accepted CRM facts, keeps null/omission distinct and resets without pulls", async (t) => {
  const db = openDatabase(":memory:", "hybrid");
  t.after(() => db.close());
  await initializeSourceWorkspace(db);
  const { records } = await createFixtureSourceAdapters().crm.pull();
  let rows = records.map((record) => ({
    ...record,
    provenance: "live" as const,
  })) as SourceRecord[];
  let pulls = 0;
  let planPulls = 0;
  let fail = false;
  const { records: plans } = await createFixtureSourceAdapters().pages.pull();
  assert.throws(
    () => createWorkspaceSources(db, { sourceMode: "hybrid" }),
    /hybrid_sources_not_configured/,
  );
  const source = createWorkspaceSources(
    db,
    { sourceMode: "hybrid" },
    {
      now: () => at,
      adapters: {
        purple_crm: {
          source: "purple_crm",
          async pull() {
            pulls++;
            if (fail) throw new PurpleReadError("authentication");
            return { records: rows, nextCheckpoint: "accepted-crm" };
          },
        },
        purple_pages: {
          source: "purple_pages",
          async pull() {
            planPulls++;
            return {
              records: plans.map((plan) => ({
                ...plan,
                provenance: "live" as const,
                canonicalPovId: undefined,
              })),
              nextCheckpoint: "accepted-pages",
            };
          },
        },
      },
    },
  );
  assert.equal(
    (await source.sync(admin, "eval_instances")).sources[2]?.attempt?.status,
    "blocked",
  );
  await source.sync(admin, "purple_crm");
  await source.sync(admin, "purple_pages");
  const lantern = rows.find(
    (row) => row.key.externalId === FIXTURE_KEYS.opportunities.planned,
  );
  assert.ok(lantern?.kind === "opportunity");
  const { stage: _omitted, ...withoutStage } = lantern;
  rows = [{ ...withoutStage, valueCents: null }];
  await source.sync(admin, "purple_crm");
  const commercial = db
    .prepare("SELECT stage, value_cents FROM opportunities WHERE id = ?")
    .get(lantern.key.externalId);
  assert.equal(commercial?.stage, "Evaluation");
  assert.equal(commercial?.value_cents, null);
  fail = true;
  await source.sync(admin, "purple_crm");
  assert.equal(
    (await source.sync(admin, "purple_pages")).sources[1]?.attempt?.status,
    "blocked",
  );
  assert.equal(
    (await source.sync(admin, "eval_instances")).sources[2]?.attempt?.status,
    "blocked",
  );
  const crmBefore = source.status(admin).sources[0];
  const pagesBefore = source.status(admin).sources[1];
  const rebuilt = await source.reset(admin, workspaceResetConfirmation);
  assert.equal(pulls, 3);
  assert.equal(planPulls, 1);
  assert.equal(rebuilt.instanceCount, 1);
  assert.equal(rebuilt.grantCount, 2);
  assert.deepEqual(rebuilt.sources[0], crmBefore);
  assert.deepEqual(rebuilt.sources[1], pagesBefore);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS count FROM plan_links").get()?.count,
    2,
  );
  assert.equal(
    db
      .prepare(
        "SELECT checkpoint FROM source_sync_state WHERE source_system = 'purple_crm'",
      )
      .get()?.checkpoint,
    "accepted-crm",
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS count FROM accounts").get()?.count,
    4,
  );
});
