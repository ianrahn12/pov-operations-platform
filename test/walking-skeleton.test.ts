import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createFirstFixtureSync } from "../src/application/fixture-sync.ts";
import { createRegistry } from "../src/application/registry.ts";
import type { PovDetail, RegistryIndex } from "../src/contracts/registry.ts";
import { openDatabase } from "../src/db/database.ts";
import { fixtureEvalStore } from "../src/db/fixture-eval-store.ts";
import {
  fixturePersonaDirectory,
  initializeOfflineFixtures,
} from "../src/db/fixture-seed.ts";
import { registryStore } from "../src/db/registry-store.ts";
import {
  createFixtureSourceAdapters,
  FIXTURE_KEYS,
} from "../src/sources/fixtures.ts";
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

async function start(t: TestContext, nextPovId?: () => string) {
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

  async function boot() {
    db = openDatabase(path);
    await initializeOfflineFixtures(db);
    const store = registryStore(db);
    server = createApp(db, dir, {
      sessions: createPersonaSessions(fixturePersonaDirectory(db), {
        workspaceAllowed: () => true,
        secureCookies: false,
      }),
      registry: createRegistry(store, { now: () => at, nextPovId }),
      integrations: createFirstFixtureSync(
        fixtureEvalStore(db),
        store,
        createFixtureSourceAdapters("servicenow").evalInstances,
        () => at,
      ),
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
    restart: async () => {
      await stop();
      await boot();
    },
  };
}

test("the seeded Lantern retains its ID through staffing, Eval Instance replay, closure and restart", async (t) => {
  const app = await start(t);
  const { hit, request, select } = app;
  assert.equal((await hit("/integrations")).status, 401);
  await request("/povs", 401);
  const selection = await select("fixture-se");
  assert.equal(selection.persona.role, "se");
  assert.equal(selection.capabilities.administration, false);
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
  const first = await request(
    "/integrations/eval-instances/sync",
    200,
    "POST",
    {},
  );
  assert.deepEqual(first, {
    seedAnchor: "2026-06-15",
    revision: 1,
    requestCount: 1,
    instanceCount: 1,
    lastSuccessfulSyncAt: at,
  });
  assert.deepEqual(
    await request("/integrations/eval-instances/sync", 200, "POST", {}),
    first,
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
    [["fixture-instance-lantern-sn", "servicenow"]],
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
    ["environment_linked", "pov_closed", "staffing_changed"],
  );
  assert.deepEqual(
    app
      .db()
      .prepare("SELECT new_count FROM sync_runs ORDER BY rowid")
      .all()
      .map(({ new_count }) => new_count),
    [2, 0],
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
