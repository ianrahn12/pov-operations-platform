import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createRegistry } from "../src/application/registry.ts";
import { createReporting } from "../src/application/reporting.ts";
import { createWorkspaceSources } from "../src/application/workspace-sources.ts";
import type {
  OperationsWorkspace,
  PovDetail,
  RegistryIndex,
  RegistryNotification,
} from "../src/contracts/registry.ts";
import { openDatabase } from "../src/db/database.ts";
import type { IntegrationSourcesView } from "../src/contracts/source-workspace.ts";
import {
  fixturePersonaDirectory,
  initializeOfflineFixtures,
} from "../src/db/fixture-seed.ts";
import { registryStore } from "../src/db/registry-store.ts";
import { reportingStore } from "../src/db/reporting-store.ts";
import { FIXTURE_KEYS } from "../src/sources/fixtures.ts";
import { createApp } from "../src/web/app.ts";
import { createPersonaSessions } from "../src/web/persona-session.ts";

const at = "2026-06-15T12:30:00.000Z";
const povId = "fixture-pov-lantern";
const route = `/povs/${povId}`;
const completed = {
  outcome: "technical_win",
  completedOn: "2026-06-10",
  rationale: "Validated fictional dispatch routing",
  acknowledgmentStatus: "pending",
  objections: "Fictional fallback review",
};

async function start(
  t: TestContext,
  nextPovId?: () => string,
  extraPersonas = false,
) {
  const dir = mkdtempSync(join(tmpdir(), "pov-walking-"));
  writeFileSync(
    join(dir, "index.html"),
    "<!doctype html><title>POV test shell</title>",
  );
  const path = join(dir, "offline.sqlite");
  let db: ReturnType<typeof openDatabase>;
  let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
  let base: string;
  let cookie = "";
  let clock = at;

  async function boot() {
    db = openDatabase(path);
    await initializeOfflineFixtures(db);
    const store = registryStore(db);
    const directory = fixturePersonaDirectory(db);
    server = createApp(db, dir, {
      sessions: createPersonaSessions(
        extraPersonas
          ? {
              ...directory,
              find(id) {
                const known = directory.find(id);
                if (known) return known;
                const person = db
                  .prepare("SELECT name, role FROM people WHERE id = ?")
                  .get(id);
                if (
                  !person ||
                  (person.role !== "se" && person.role !== "manager")
                )
                  return undefined;
                const managedTeamIds = db
                  .prepare(
                    "SELECT team_id AS id FROM team_managers WHERE manager_id = ?",
                  )
                  .all(id)
                  .map(({ id }) => String(id));
                return {
                  summary: {
                    id,
                    label: String(person.name),
                    role: person.role,
                  },
                  actor: { id, role: person.role, managedTeamIds },
                };
              },
            }
          : directory,
        {
          workspaceAllowed: () => true,
          secureCookies: false,
        },
      ),
      registry: createRegistry(store, { now: () => clock, nextPovId }),
      integrations: createWorkspaceSources(
        db,
        { sourceMode: "offline" },
        { now: () => at },
      ),
      reporting: createReporting(reportingStore(db)),
      sourceMode: "offline",
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    base = `http://127.0.0.1:${address.port}`;
  }
  async function stop() {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    db.close();
  }
  await boot();
  t.after(async () => {
    if (server.listening) await stop();
    rmSync(dir, { recursive: true, force: true });
  });

  function hit(path: string, method = "GET", data?: object) {
    return fetch(`${base}${path}`, {
      method,
      headers: {
        Accept: "text/html",
        ...(cookie ? { Cookie: cookie } : {}),
        ...(data ? { "Content-Type": "application/json" } : {}),
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
  }
  async function request<T = unknown>(
    path: string,
    status: number,
    method?: string,
    data?: object,
  ): Promise<T> {
    const response = await hit(`/api${path}`, method, data);
    assert.equal(response.status, status, `${method ?? "GET"} ${path}`);
    assert.match(
      response.headers.get("content-type") ?? "",
      /^application\/json/,
    );
    assert.equal(response.headers.get("cache-control"), "no-store");
    return response.json();
  }
  async function select(id: string) {
    const response = await hit("/api/session", "POST", {
      personaId: id,
      role: "admin",
    });
    assert.equal(response.status, 200);
    cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
    assert.match(cookie, /^pov_mvp_persona=/);
    return response.json();
  }
  return {
    hit,
    request,
    select,
    db: () => db,
    time: (next: string) => {
      clock = next;
    },
    restart: async () => {
      await stop();
      await boot();
    },
  };
}

test("the seeded Lantern retains its ID through staffing, Eval Instance replay, closure and restart", async (t) => {
  const app = await start(t);
  const { hit, request, select } = app;
  const unavailable = await hit("/integrations");
  assert.equal(unavailable.status, 401);
  assert.equal(
    await unavailable.text(),
    "Choose a view on the home page first",
  );
  const directory = await request<{
    personas: { id: string; label: string }[];
  }>("/personas", 200);
  assert.deepEqual(
    directory.personas.map(({ id, label }) => ({ id, label })),
    [
      { id: "fixture-se", label: "Solutions engineer" },
      { id: "fixture-manager", label: "SE manager" },
      { id: "fixture-executive", label: "Executive" },
      { id: "fixture-admin", label: "Administrator" },
    ],
  );
  await request("/povs", 401);
  const selection = await select("fixture-se");
  assert.equal(selection.persona.role, "se");
  assert.equal(selection.capabilities.administration, false);
  const teamUnavailable = await hit("/team-workspace");
  assert.equal(teamUnavailable.status, 403);
  assert.equal(
    await teamUnavailable.text(),
    "Team workspace is not available in this view.",
  );
  for (const path of ["/integrations", "/settings"]) {
    assert.equal((await hit(path)).status, 403);
    await request(path, 403);
  }
  await request("/integrations/eval-instances/sync", 403, "POST", {});
  await request(route, 404);
  await request(`${route}/closure`, 404, "POST", completed);
  await request("/povs", 404, "POST", {
    name: "Outside team",
    type: "labs",
    opportunityId: FIXTURE_KEYS.opportunities.won,
  });
  const separate = await request<{ povId: string; canView: boolean }>(
    "/povs",
    201,
    "POST",
    {
      name: "Separate dispatch rehearsal",
      type: "labs",
      opportunityId: FIXTURE_KEYS.opportunities.planned,
      role: "admin",
      primeSeId: "fixture-admin",
    },
  );
  assert.match(separate.povId, /^[0-9a-f-]{36}$/);
  assert.equal(separate.canView, true);
  const registered = await request<PovDetail>(`/povs/${separate.povId}`, 200);
  assert.equal(registered.row.lifecycle, "planned");
  assert.equal(registered.row.primeSeName, "Riley Finch");
  assert.deepEqual(
    registered.products.map(({ id }) => id),
    ["moveworks"],
  );
  await request(`/povs/${separate.povId}/staffing`, 403, "PUT", {
    primeSeId: "fixture-se",
  });

  await select("fixture-manager");
  const before = await request<PovDetail>(route, 200);
  assert.equal(before.row.primeSeName, null);
  assert.deepEqual(
    before.staffing?.candidates,
    before.staffing?.teams.find(
      ({ id }) => id === before.staffing?.currentTeamId,
    )?.candidates,
  );
  assert.ok(before.staffing?.candidates.some(({ id }) => id === "fixture-se"));
  assert.deepEqual(
    before.products.map(({ id }) => id),
    ["moveworks"],
  );
  assert.deepEqual(before.environments, []);
  await request(`${route}/staffing`, 400, "PUT", {
    primeSeId: "fixture-se-observatory",
  });
  const assigned = await request<PovDetail>(`${route}/staffing`, 200, "PUT", {
    primeSeId: "fixture-se",
  });
  assert.equal(assigned.row.primeSeName, "Riley Finch");
  await request(`${route}/staffing`, 200, "PUT", { primeSeId: "fixture-se" });
  await request(`${route}/closure`, 403, "POST", completed);

  await select("fixture-admin");
  assert.equal((await hit("/integrations")).status, 200);
  assert.equal((await hit("/settings")).status, 200);
  const first = await request<IntegrationSourcesView>(
    "/integrations/eval-instances/sync",
    200,
    "POST",
    {},
  );
  const countEval = ({
    seedAnchor,
    revision,
    requestCount,
    instanceCount,
  }: IntegrationSourcesView) => [
    seedAnchor,
    revision,
    requestCount,
    instanceCount,
  ];
  assert.deepEqual(countEval(first), ["2026-06-15", 0, 1, 2]);
  const replay = await request<IntegrationSourcesView>(
    "/integrations/eval-instances/sync",
    200,
    "POST",
    {},
  );
  assert.deepEqual(countEval(replay), countEval(first));
  assert.equal(
    replay.sources.find(({ source }) => source === "eval_instances")
      ?.lastSuccessfulSyncAt,
    at,
  );
  const index = await request<RegistryIndex>("/povs", 200);
  assert.deepEqual(
    index.rows.map((row) => row.povId).sort(),
    [separate.povId, povId].sort(),
  );
  const linked = await request<PovDetail>(route, 200);
  assert.equal(linked.row.lifecycle, "planned");
  assert.equal(
    linked.environments[0]?.request.externalId,
    "fixture-request-lantern",
  );
  assert.deepEqual(
    linked.environments[0]?.instances.map(({ externalId, platform }) => [
      externalId,
      platform,
    ]),
    [
      ["fixture-instance-lantern-sn", "servicenow"],
      ["fixture-instance-lantern-mw", "moveworks"],
    ],
  );
  assert.deepEqual(
    (await request<PovDetail>(`/povs/${separate.povId}`, 200)).environments,
    [],
  );

  await select("fixture-se");
  await request(`${route}/closure`, 400, "POST", {
    ...completed,
    completedOn: "2026-02-30",
  });
  await request(`${route}/closure`, 400, "POST", {
    ...completed,
    acknowledgmentStatus: "received",
  });
  const closed = await request<PovDetail>(`${route}/closure`, 200, "POST", {
    ...completed,
    accountableSeId: "fixture-admin",
    teamId: "fixture-team-observatory",
  });
  assert.equal(closed.row.lifecycle, "closed");
  assert.equal(closed.closure?.snapshot.accountableSeId, "fixture-se");
  assert.equal(closed.closure?.snapshot.teamId, "fixture-team-dispatch");
  assert.equal(closed.closure?.snapshot.recordedById, "fixture-se");
  assert.equal(closed.closure?.snapshot.recordedAt, at);
  assert.equal(closed.closure?.snapshot.completedOn, "2026-06-10");
  assert.equal(
    closed.closure?.snapshot.evidence?.acknowledgmentStatus,
    "pending",
  );
  assert.equal(closed.closure?.snapshot.evidence?.criteriaResults.length, 1);
  assert.equal(
    closed.closure?.snapshot.evidence?.supportingNotes,
    completed.rationale,
  );
  await request(`${route}/closure`, 403, "POST", completed);
  assert.equal(
    app
      .db()
      .prepare("SELECT outcome FROM opportunities WHERE id = ?")
      .get(FIXTURE_KEYS.opportunities.planned)?.outcome,
    "pending",
  );
  assert.deepEqual(
    app
      .db()
      .prepare(
        "SELECT kind FROM activity_events WHERE pov_id = ? ORDER BY kind",
      )
      .all(povId)
      .map(({ kind }) => kind),
    [
      "environment_linked",
      "eval_instance_accepted",
      "eval_instance_accepted",
      "pov_closed",
      "staffing_changed",
    ],
  );
  assert.deepEqual(
    app
      .db()
      .prepare("SELECT new_count FROM sync_runs ORDER BY rowid")
      .all()
      .map(({ new_count }) => new_count),
    [3, 0],
  );

  app
    .db()
    .prepare(
      "UPDATE success_criteria SET result = 'changed after closure' WHERE pov_id = ?",
    )
    .run(povId);
  await app.restart();
  await request(route, 401);
  await select("fixture-se");
  assert.equal((await hit(route)).status, 200);
  const after = await request<PovDetail>(route, 200);
  assert.deepEqual(after.closure, closed.closure);
  assert.deepEqual(after.environments, closed.environments);
  assert.equal(after.criteria[0]?.result, "changed after closure");
  assert.equal((await hit("/integrations")).status, 403);
});

test("one normally registered POV can traverse all four steps on isolated injected fixture data", async (t) => {
  const app = await start(t, () => povId);
  const { request, select } = app;
  app.db().prepare("DELETE FROM povs WHERE id = ?").run(povId);
  app
    .db()
    .prepare(
      "DELETE FROM synthetic_org_mappings WHERE field = 'prime_se_id' AND opportunity_id = ?",
    )
    .run(FIXTURE_KEYS.opportunities.planned);
  await select("fixture-se");
  app
    .db()
    .exec(
      "CREATE TRIGGER test_reject_product BEFORE INSERT ON pov_products BEGIN SELECT RAISE(ABORT, 'test rollback'); END",
    );
  const input = {
    name: "Connected dispatch walkthrough",
    type: "traditional",
    opportunityId: FIXTURE_KEYS.opportunities.planned,
  };
  await request("/povs", 500, "POST", input);
  assert.equal(
    app.db().prepare("SELECT COUNT(*) AS total FROM povs").get()?.total,
    0,
  );
  app.db().exec("DROP TRIGGER test_reject_product");
  assert.deepEqual(await request("/povs", 201, "POST", input), {
    povId,
    canView: false,
  });
  await select("fixture-manager");
  await request(`${route}/staffing`, 200, "PUT", { primeSeId: "fixture-se" });
  await select("fixture-admin");
  await request("/integrations/eval-instances/sync", 200, "POST", {});
  await select("fixture-se");
  app.db().exec(`
    CREATE TRIGGER test_reject_event BEFORE INSERT ON activity_events WHEN NEW.kind = 'pov_closed'
    BEGIN SELECT RAISE(ABORT, 'test rollback'); END
  `);
  await request(`${route}/closure`, 500, "POST", completed);
  assert.equal(
    app.db().prepare("SELECT COUNT(*) AS total FROM pov_closures").get()?.total,
    0,
  );
  assert.equal((await request<PovDetail>(route, 200)).row.lifecycle, "planned");
  app.db().exec("DROP TRIGGER test_reject_event");
  const closed = await request<PovDetail>(`${route}/closure`, 200, "POST", {
    ...completed,
    outcome: "inconclusive",
  });
  assert.equal(closed.closure?.snapshot.povId, povId);
  assert.equal(closed.closure?.snapshot.accountableSeId, "fixture-se");
  assert.equal(closed.row.povId, povId);
  assert.deepEqual(
    closed.products.map(({ id }) => id),
    ["moveworks"],
  );
  assert.equal(
    closed.environments[0]?.request.externalId,
    "fixture-request-lantern",
  );
  assert.equal(
    app.db().prepare("SELECT COUNT(*) AS total FROM povs").get()?.total,
    1,
  );
});

test("contributors have revocable evaluation access and only their own dated effort", async (t) => {
  const app = await start(t, undefined, true);
  const { request, select } = app;
  const db = app.db();
  const riley = "fixture-se";
  const devon = "fixture-se-observatory";
  const jordan = "fixture-se-collab";
  const dispatch = "fixture-team-dispatch";
  const observatory = "fixture-team-observatory";
  const effort = `${route}/effort/2026-06-12`;
  const membership = (id: string) => `${route}/contributors/${id}`;
  db.prepare(
    "INSERT INTO people(id,name,role,team_id) VALUES (?, 'Jordan Lark', 'se', NULL)",
  ).run(jordan);

  await select("fixture-manager");
  assert.equal((await app.hit("/team-workspace")).status, 200);
  await request(`${route}/staffing`, 200, "PUT", { primeSeId: riley });
  await request(`${route}/staffing`, 403, "PUT", {
    primeSeId: devon,
    teamId: observatory,
  });
  await request(membership(riley), 400, "PUT", { kind: "collaborator" });
  db.exec(`CREATE TRIGGER deny_contributor_audit BEFORE INSERT ON activity_events WHEN NEW.kind = 'contributor_changed'
    BEGIN SELECT RAISE(ABORT, 'fixture rollback'); END`);
  await request(membership(devon), 500, "PUT", { kind: "servicenow_se" });
  assert.equal(
    db.prepare("SELECT COUNT(*) AS total FROM pov_contributors").get()?.total,
    0,
  );
  db.exec("DROP TRIGGER deny_contributor_audit");
  await request(membership(devon), 200, "PUT", { kind: "servicenow_se" });
  await request(membership(devon), 200, "PUT", { kind: "servicenow_se" });
  await request(membership(jordan), 200, "PUT", { kind: "collaborator" });
  assert.equal(
    db
      .prepare(
        "SELECT COUNT(*) AS total FROM activity_events WHERE kind = 'contributor_changed'",
      )
      .get()?.total,
    2,
  );
  await request(effort, 403, "PUT", { minutes: 60, seId: riley });

  await select(riley);
  await request(effort, 200, "PUT", { minutes: 60 });
  await select(devon);
  assert.equal((await app.hit("/team-workspace")).status, 403);
  await request("/workspaces/team", 403);
  const participant = await request<PovDetail>(route, 200);
  assert.equal(participant.access, "participation");
  await request(`${route}/sources`, 403);
  assert.ok(participant.criteria.length);
  assert.ok(participant.scope);
  assert.equal(participant.commercial, null);
  for (const field of [
    participant.environments,
    participant.activity,
    participant.effort,
    participant.closureOutcomes,
  ])
    assert.deepEqual(field, []);
  assert.equal(participant.staffing, null);
  assert.equal(participant.executionEditor, null);
  assert.equal(participant.healthReasons, null);
  const mine = await request<OperationsWorkspace>("/workspaces/my", 200);
  assert.deepEqual(mine.owned, []);
  assert.deepEqual(
    mine.collaborating.map(({ povId }) => povId),
    [povId],
  );
  await request(effort, 403, "PUT", { minutes: 90, seId: riley });
  await request(effort, 400, "PUT", { minutes: -10 });
  await request(`${route}/effort/2026-02-30`, 400, "PUT", { minutes: 90 });
  await request(`${route}/staffing`, 403, "PUT", { primeSeId: riley });
  await request(membership(jordan), 403, "PUT", { kind: null });
  await request(`${route}/closure`, 403, "POST", completed);
  await request(`${route}/risk`, 403, "PUT", { reason: "Not authorized" });
  const logged = await request<PovDetail>(effort, 200, "PUT", { minutes: 90 });
  const original = logged.effort[0];
  assert.equal(original?.contributorTeamId, observatory);
  db.prepare("UPDATE people SET team_id = ? WHERE id = ?").run(dispatch, devon);
  app.time("2026-06-17T12:00:00.000Z");
  db.exec(`CREATE TRIGGER deny_effort_audit BEFORE INSERT ON activity_events WHEN NEW.kind = 'effort_saved'
    BEGIN SELECT RAISE(ABORT, 'fixture rollback'); END`);
  await request(effort, 500, "PUT", { minutes: 120 });
  assert.equal((await request<PovDetail>(route, 200)).effort[0]?.minutes, 90);
  db.exec("DROP TRIGGER deny_effort_audit");
  const corrected = await request<PovDetail>(effort, 200, "PUT", {
    minutes: 120,
    contributorTeamId: dispatch,
  });
  assert.equal(corrected.effort[0]?.id, original?.id);
  assert.equal(corrected.effort[0]?.contributorTeamId, observatory);
  assert.equal(corrected.effort[0]?.createdAt, original?.createdAt);
  assert.equal(corrected.effort[0]?.minutes, 120);
  await select(jordan);
  const unmapped = await request<PovDetail>(effort, 200, "PUT", { minutes: 0 });
  assert.equal(unmapped.effort[0]?.contributorTeamId, null);
  await select("fixture-manager");
  assert.deepEqual(
    (await request<OperationsWorkspace>("/workspaces/team", 200)).effort.map(
      ({ minutes }) => minutes,
    ),
    [60],
  );
  await request(membership(devon), 200, "PUT", { kind: null });
  await select(devon);
  await request(route, 404);
  await request(effort, 404, "PUT", { minutes: 121 });
  const after = await request<OperationsWorkspace>("/workspaces/my", 200);
  assert.deepEqual(after.collaborating, []);
  assert.deepEqual(
    after.effort.map(
      ({ id, minutes, currentDetailVisible, povId, povName }) => [
        id,
        minutes,
        currentDetailVisible,
        povId,
        povName,
      ],
    ),
    [[original?.id, 120, false, null, "Historical entry"]],
  );
  await select("fixture-executive");
  const team = await request<OperationsWorkspace>("/workspaces/team", 200);
  assert.equal(
    team.effort.reduce((total, { minutes }) => total + minutes, 0),
    180,
  );
  assert.equal(team.team.length, 1);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS total FROM pov_contributors").get()?.total,
    1,
  );

  await select(riley);
  const closed = (
    await request<PovDetail>(`${route}/closure`, 200, "POST", completed)
  ).closure;
  await select(jordan);
  assert.equal((await request<PovDetail>(route, 200)).access, "participation");
  await request(membership(jordan), 403, "PUT", { kind: null });
  db.exec(`
    INSERT INTO people(id, name, role, team_id) VALUES ('fixture-other-manager', 'Parker Holt', 'manager', 'fixture-team-observatory');
    INSERT INTO team_managers(team_id, manager_id) VALUES ('fixture-team-observatory', 'fixture-other-manager');
  `);
  await select("fixture-other-manager");
  await request(membership(jordan), 404, "PUT", { kind: null });
  await select("fixture-manager");
  await request(membership(jordan), 403, "PUT", { kind: "servicenow_se" });
  await request(membership(devon), 403, "PUT", { kind: "collaborator" });
  const removed = await request<PovDetail>(membership(jordan), 200, "PUT", {
    kind: null,
  });
  assert.deepEqual(removed.closure, closed);
  assert.equal(
    removed.activity.filter(({ kind }) => kind === "contributor_changed")
      .length,
    4,
  );
  await select(jordan);
  await request(route, 404);
  await request(effort, 404, "PUT", { minutes: 1 });
  assert.equal(
    (await request<OperationsWorkspace>("/workspaces/my", 200)).effort[0]
      ?.minutes,
    0,
  );
});

test("cancellation before assignment is team-only and reassignment freezes closure credit", async (t) => {
  const ids = [
    "test-registry-never-assigned",
    "test-registry-previously-assigned",
  ];
  const app = await start(t, () => ids.shift() ?? "unexpected", true);
  const db = app.db();
  const { request, select } = app;
  const dispatch = "fixture-team-dispatch";
  const observatory = "fixture-team-observatory";
  const cancelled = {
    outcome: "cancelled",
    completedOn: "2026-06-12",
    rationale: "Fictional customer withdrew",
  };
  db.prepare(
    "DELETE FROM synthetic_org_mappings WHERE field = 'prime_se_id' AND opportunity_id = ?",
  ).run(FIXTURE_KEYS.opportunities.planned);
  db.exec(`
    INSERT INTO people(id, name, role, team_id) VALUES ('fixture-other-manager', 'Parker Holt', 'manager', 'fixture-team-observatory');
    INSERT INTO team_managers(team_id, manager_id) VALUES ('fixture-team-observatory', 'fixture-other-manager');
  `);
  await select("fixture-se");
  const create = async (name: string) =>
    (
      await request<{ povId: string }>("/povs", 201, "POST", {
        name,
        type: "labs",
        opportunityId: FIXTURE_KEYS.opportunities.planned,
      })
    ).povId;
  const never = await create("Never staffed");
  const past = await create("Previously staffed");
  await select("fixture-other-manager");
  await request(`/povs/${never}/closure`, 404, "POST", cancelled);
  await select("fixture-manager");
  await request(`/povs/${never}/closure`, 403, "POST", completed);
  const ended = await request<PovDetail>(
    `/povs/${never}/closure`,
    200,
    "POST",
    cancelled,
  );
  assert.equal(ended.closure?.snapshot.accountableSeId, null);
  assert.equal(ended.closure?.snapshot.teamId, dispatch);
  await request(`/povs/${past}/staffing`, 200, "PUT", {
    primeSeId: "fixture-se",
  });
  await request(`/povs/${past}/staffing`, 200, "PUT", { primeSeId: null });
  await request(`/povs/${past}/closure`, 403, "POST", cancelled);
  assert.equal(
    (await request<PovDetail>(`/povs/${past}`, 200)).row.teamName,
    "Moveworks",
  );
  await request(`/povs/${past}/staffing`, 403, "PUT", {
    primeSeId: "fixture-se-observatory",
    teamId: observatory,
  });
  await select("fixture-admin");
  const moved = await request<PovDetail>(`/povs/${past}/staffing`, 200, "PUT", {
    primeSeId: "fixture-se-observatory",
    teamId: observatory,
  });
  const event = moved.activity.find(({ kind }) => kind === "staffing_changed");
  assert.equal(event?.actorId, "fixture-admin");
  assert.equal(event?.occurredAt, at);
  assert.deepEqual(event?.before, {
    teamId: dispatch,
    primeSeId: null,
    assignmentOrigin: "local",
  });
  assert.deepEqual(event?.after, {
    teamId: observatory,
    primeSeId: "fixture-se-observatory",
    assignmentOrigin: "local",
  });
  await select("fixture-manager");
  await request(`/povs/${past}`, 404);
  await select("fixture-se-observatory");
  const snapshot = (
    await request<PovDetail>(`/povs/${past}/closure`, 200, "POST", completed)
  ).closure?.snapshot;
  assert.equal(snapshot?.completedOn, "2026-06-10");
  assert.equal(snapshot?.accountableSeId, "fixture-se-observatory");
  assert.equal(snapshot?.teamId, observatory);
  await select("fixture-admin");
  await request(`/povs/${past}/staffing`, 403, "PUT", {
    primeSeId: "fixture-se",
    teamId: dispatch,
  });
  assert.deepEqual(
    (await request<PovDetail>(`/povs/${past}`, 200)).closure?.snapshot,
    snapshot,
  );
});

test("a manually resolved unassigned alert stays resolved after re-evaluation, keeping its stored reason", async (t) => {
  const app = await start(t);
  const { request, select } = app;
  await select("fixture-manager");
  const [alert] = await request<RegistryNotification[]>("/notifications", 200);
  assert.equal(alert?.reason, "Assign an accountable prime SE.");
  await request(`/notifications/${alert.id}`, 200, "PUT", {
    action: "resolve",
  });
  for (let i = 0; i < 2; i++) {
    const after = await request<RegistryNotification[]>("/notifications", 200);
    assert.equal(after.length, 1);
    assert.equal(after[0]?.id, alert.id);
    assert.ok(after[0]?.resolvedAt);
  }
});
test("execution stays separate from provisioning and notification occurrences follow rule state", async (t) => {
  const app = await start(t);
  const { request, select } = app;
  const alerts = () => request<RegistryNotification[]>("/notifications", 200);
  await request("/notifications", 401);
  await select("fixture-manager");
  const initial = await alerts();
  assert.equal(initial.length, 1);
  assert.equal(initial[0]?.severity, "high");
  const unassigned = initial[0]?.id;
  assert.ok(unassigned);
  assert.deepEqual(await alerts(), initial);
  await request(`${route}/staffing`, 200, "PUT", { primeSeId: "fixture-se" });
  assert.ok((await alerts()).find(({ id }) => id === unassigned)?.resolvedAt);
  await select("fixture-se");
  const execution = {
    name: "Lantern Dispatch evaluation",
    lifecycle: "active",
    productIds: [],
    criteria: [],
    targetCompletionOn: "2026-06-19",
  };
  await request(`${route}/execution`, 400, "PUT", execution);
  const started = await request<PovDetail>(`${route}/execution`, 200, "PUT", {
    ...execution,
    actualStartOn: "2026-06-12",
  });
  assert.deepEqual(
    started.products.map(({ id }) => id),
    ["moveworks"],
  );
  assert.equal(started.row.lifecycle, "active");
  assert.equal(started.row.health, "at_risk");
  assert.deepEqual(started.healthReasons, [
    { ruleId: "due_soon", reason: "Target completion is 2026-06-19." },
    {
      ruleId: "missing_criteria",
      reason: "Document success criteria for the active evaluation.",
    },
  ]);
  assert.equal(started.row.reconciliation, "incomplete");
  assert.deepEqual(started.environments, []);
  assert.equal(
    (await alerts()).filter(({ resolvedAt }) => !resolvedAt).length,
    3,
  );
  await request(`${route}/risk`, 200, "PUT", {
    reason: "Fictional sponsor escalation",
  });
  assert.ok(
    (await request<PovDetail>(route, 200)).healthReasons?.some(
      ({ ruleId, reason }) =>
        ruleId === "manual_risk" && reason === "Fictional sponsor escalation",
    ),
  );
  await select("fixture-manager");
  const manual = (await alerts()).find(
    ({ reason }) => reason === "Fictional sponsor escalation",
  );
  assert.ok(manual);
  const update = `/notifications/${manual.id}`;
  await select("fixture-executive");
  await request(update, 403, "PUT", { action: "acknowledge" });
  await select("fixture-manager");
  assert.equal(
    (
      await request<RegistryNotification[]>(update, 200, "PUT", {
        action: "acknowledge",
      })
    ).find(({ id }) => id === manual.id)?.acknowledgedAt,
    at,
  );
  const acknowledged = await alerts();
  assert.deepEqual(await alerts(), acknowledged);
  await app.restart();
  await select("fixture-manager");
  assert.deepEqual(await alerts(), acknowledged);
  await request(update, 200, "PUT", {
    action: "resolve",
    reason: "Agency notified",
  });
  assert.equal(
    (await alerts()).filter(({ reason }) => reason === manual.reason).length,
    1,
  );
  await select("fixture-se");
  assert.equal((await request<PovDetail>(route, 200)).row.health, "at_risk");
  await request(`${route}/risk`, 200, "PUT", {
    reason: "Fictional sponsor escalation, additional evidence",
  });
  await select("fixture-manager");
  const distinct = (await alerts()).find(
    ({ reason, resolvedAt }) =>
      reason.includes("additional evidence") && !resolvedAt,
  );
  assert.ok(distinct && distinct.id !== manual.id && !distinct.acknowledgedAt);
  await select("fixture-se");
  await request(`${route}/risk`, 200, "PUT", { reason: null });
  await select("fixture-manager");
  assert.ok((await alerts()).find(({ id }) => id === distinct.id)?.resolvedAt);
  await request("/settings/risk-rules/due_soon", 403, "PUT", {});
  await select("fixture-admin");
  await request("/settings/risk-rules/due_soon", 200, "PUT", {
    enabled: false,
    severity: "medium",
    threshold: 5,
    routing: ["prime_se"],
  });
  assert.ok(
    (await alerts())
      .filter(({ reason }) => reason.startsWith("Target completion"))
      .every(({ resolvedAt }) => resolvedAt),
  );
});

test("detail health explanations retain stored escalation but exclude hygiene and closed execution", async (t) => {
  const { db, request, select } = await start(t);
  db().exec(
    "UPDATE povs SET lifecycle='active', actual_start_on='2026-06-01', target_completion_on='2026-06-14', manual_risk_reason='Fictional recovery plan', manual_risk_by_id='fixture-manager', manual_risk_at='2026-06-12T00:00:00.000Z' WHERE id='fixture-pov-lantern'; UPDATE risk_rules SET enabled=0 WHERE id='manual_risk'",
  );
  await select("fixture-executive");
  const detail = await request<PovDetail>(route, 200);
  assert.equal(detail.row.health, "at_risk");
  assert.ok(
    detail.healthReasons?.some(
      ({ ruleId, reason }) =>
        ruleId === "manual_risk" && reason === "Fictional recovery plan",
    ),
  );
  assert.ok(detail.healthReasons?.some(({ ruleId }) => ruleId === "overdue"));
  assert.ok(
    detail.healthReasons?.every(
      ({ ruleId }) =>
        !["missing_source", "commercial_followup"].includes(ruleId),
    ),
  );
  db().exec(
    "BEGIN; UPDATE povs SET lifecycle='closed' WHERE id='fixture-pov-lantern'; INSERT INTO pov_closures(pov_id, outcome, completed_on, rationale, recorded_at, recorded_by_id, accountable_se_id, team_id, actual_start_on) SELECT id, 'cancelled', '2026-06-13', 'Fictional cancellation', '2026-06-13T00:00:00.000Z', 'fixture-manager', prime_se_id, team_id, actual_start_on FROM povs WHERE id='fixture-pov-lantern'; COMMIT",
  );
  assert.deepEqual((await request<PovDetail>(route, 200)).healthReasons, []);
});
