import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import { createReporting } from "../src/application/reporting.ts";
import { createRegistry } from "../src/application/registry.ts";
import type {
  ReportMetricId,
  ReportResponse,
} from "../src/contracts/reporting.ts";
import { openDatabase } from "../src/db/database.ts";
import { fixturePersonaDirectory } from "../src/db/fixture-seed.ts";
import { registryStore } from "../src/db/registry-store.ts";
import { reportingStore } from "../src/db/reporting-store.ts";
import { writeTransaction } from "../src/db/transactions.ts";
import { calendarDays } from "../src/domain/reporting-cohorts.ts";
import { createPersonaSessions } from "../src/web/persona-session.ts";
import { reportingRouter } from "../src/web/reporting.ts";
import {
  collaborator,
  devon,
  dispatch,
  observatory,
  observatoryManager,
  riley,
  seedReportingFixture,
} from "./reporting-fixture.ts";

const may = "from=2026-05-01&to=2026-05-31";
const june = "from=2026-06-01&to=2026-06-30";

async function reportingHttp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "pov-report-"));
  const db = openDatabase(join(dir, "offline.sqlite"));
  await seedReportingFixture(db);
  const seeds = fixturePersonaDirectory(db);
  const sessions = createPersonaSessions(
    {
      list: seeds.list,
      find(id) {
        if (id === observatoryManager)
          return {
            summary: { id, role: "manager", label: "Observatory manager" },
            actor: { id, role: "manager", managedTeamIds: [observatory] },
          };
        if (id === collaborator)
          return {
            summary: { id, role: "se", label: "Collaborating SE" },
            actor: { id, role: "se", managedTeamIds: [] },
          };
        return seeds.find(id);
      },
    },
    { workspaceAllowed: () => true, secureCookies: false },
  );
  const app = express();
  const registry = createRegistry(registryStore(db));
  app.use("/api", sessions.router);
  app.use(
    "/api",
    reportingRouter(
      createReporting(reportingStore(db), () => (id) => ({
        atRisk: id === "report-active-a1",
        reconciliation: "complete",
        complete: id !== "report-active-a2",
      })),
      sessions.actor,
    ),
  );
  app.get("/api/povs/:id", (req, res) => {
    const actor = sessions.actor(req);
    assert.ok(actor);
    try {
      res.json(registry.detail(actor, req.params.id));
    } catch (error) {
      assert.ok(
        error instanceof Error &&
          "status" in error &&
          typeof error.status === "number",
      );
      res.status(error.status).json({ error: error.message });
    }
  });
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "not_found" });
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  let cookie = "";
  async function select(personaId: string) {
    const response = await fetch(`${origin}/api/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ personaId }),
    });
    assert.equal(response.status, 200);
    cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
    assert.ok(cookie);
  }
  function request(path: string) {
    return fetch(`${origin}${path}`, {
      headers: { Cookie: cookie, Accept: "text/html" },
    });
  }
  async function report(query: string, status = 200): Promise<ReportResponse> {
    const response = await request(`/api/reporting?${query}`);
    assert.equal(response.status, status, query);
    assert.match(
      response.headers.get("content-type") ?? "",
      /^application\/json/,
    );
    assert.equal(response.headers.get("cache-control"), "no-store");
    return response.json();
  }
  return { db, select, request, report };
}

function metric(report: ReportResponse, id: ReportMetricId) {
  const metric = report.metrics.find((metric) => metric.id === id);
  assert.ok(metric, id);
  return metric;
}
function rows(report: ReportResponse) {
  assert.ok(report.drilldown);
  assert.equal(
    report.drilldown.metric.cohortSize,
    report.drilldown.rows.length,
  );
  return report.drilldown.rows;
}
const ids = (report: ReportResponse) =>
  rows(report)
    .map(({ id }) => id)
    .sort();

test("dated technical closures use frozen credit and exactly four decisions", async (t) => {
  const { report, select, db, request } = await reportingHttp(t);
  await select("fixture-executive");
  const view = await report(`${may}&metric=technical_rate`);
  assert.deepEqual(
    [
      metric(view, "technical_rate").value,
      metric(view, "technical_rate").numerator,
      metric(view, "technical_rate").cohortSize,
    ],
    [0.75, 3, 4],
  );
  assert.deepEqual(ids(view), [
    "report-hidden-may-win",
    "report-technical-loss",
    "report-win-crm-lost",
    "report-win-crm-pending",
  ]);
  assert.equal(metric(view, "closures").value, 6);
  assert.equal(metric(view, "inconclusive").value, 1);
  assert.equal(metric(view, "cancelled").value, 1);
  assert.equal(metric(view, "duration").value, 4 / 3);
  assert.deepEqual(ids(await report(`${may}&metric=duration`)), [
    "report-hidden-may-win",
    "report-technical-loss",
    "report-win-crm-lost",
  ]);
  const noDecisions = await report(
    "from=2026-05-13&to=2026-05-13&metric=technical_rate",
  );
  assert.equal(metric(noDecisions, "technical_rate").value, null);
  assert.deepEqual(ids(noDecisions), []);
  const cancelled = await report(`${may}&team=${dispatch}&metric=cancelled`);
  assert.deepEqual(ids(cancelled), ["test-registry-never-assigned"]);
  const cancelledRow = rows(cancelled)[0];
  assert.equal(cancelledRow.kind === "closure" && cancelledRow.se, null);
  assert.deepEqual(
    ids(await report(`${may}&se=${riley}&metric=cancelled`)),
    [],
  );

  db.prepare(
    "UPDATE povs SET prime_se_id = ?, team_id = ? WHERE id = 'report-hidden-may-win'",
  ).run(devon, observatory);
  await select(riley);
  const historical = await report(`${may}&metric=closures`);
  assert.deepEqual(ids(historical), ["report-hidden-may-win"]);
  const historicalRow = rows(historical)[0];
  assert.equal(
    historicalRow.kind === "closure" && historicalRow.team,
    "Moveworks",
  );
  assert.equal((await request("/api/povs/report-hidden-may-win")).status, 404);
});

test("commercial eligibility can use June attribution while preserving the May first-win date and hiding the May POV", async (t) => {
  const { report, select } = await reportingHttp(t);
  await report("metric=conversion&role=admin", 401);
  await select(observatoryManager);
  const overlap = "product=opaque-product-b&group=product";
  const view = await report(`${may}&${overlap}&metric=conversion`);
  assert.deepEqual(
    [
      metric(view, "conversion").value,
      metric(view, "conversion").numerator,
      metric(view, "conversion").cohortSize,
    ],
    [0.5, 1, 2],
  );
  assert.deepEqual(ids(view), ["report-opp-lost", "report-opp-won"]);
  assert.equal(metric(view, "commercial").value, 3);
  assert.equal(metric(view, "pending").value, 1);
  assert.deepEqual(ids(await report(`${may}&${overlap}&metric=pending`)), [
    "report-opp-pending",
  ]);
  assert.equal(metric(view, "technical_value").value, 30_000_000);
  assert.equal(metric(view, "won_value").value, 7_000_000);
  assert.equal(metric(view, "close_lag").value, 18);
  const won = rows(view).find((row) => row.id === "report-opp-won");
  assert.ok(won?.kind === "opportunity");
  assert.equal(won.firstWinOn, "2026-05-02");
  assert.equal(won.lagDays, 18);
  assert.deepEqual(
    won.povs.map(({ id }) => id),
    ["report-visible-june-repeat"],
  );
  assert.ok(!JSON.stringify(view).includes("report-hidden-may-win"));
  assert.deepEqual(
    ids(await report(`${june}&${overlap}&metric=commercial`)),
    [],
  );
  assert.deepEqual(
    ids(
      await report(
        `from=2026-05-02&to=2026-05-02&team=${observatory}&metric=commercial`,
      ),
    ),
    ["report-opp-won"],
  );
  assert.deepEqual(
    ids(
      await report(
        "from=2026-05-02&to=2026-05-02&group=month&metric=commercial&bucket=2026-05",
      ),
    ),
    ["report-opp-won"],
  );
  await report("group=pov&metric=commercial&bucket=report-hidden-may-win", 404);
  await report("group=pov&metric=commercial&bucket=not-a-real-pov", 404);
  await report("from=2026-02-30", 400);
  await report("from=2026-06-30&to=2026-06-01", 400);
  await report("metric=technical_rate&metric=conversion", 400);
  const unknown = await report(
    "from=2026-07-01&geo=APAC&country=AU&metric=unknown",
  );
  assert.deepEqual(ids(unknown), ["report-opp-unknown"]);
  assert.equal(metric(unknown, "pending").value, 0);
  assert.equal(metric(unknown, "conversion").value, null);
  assert.deepEqual(
    unknown.choices.country.map(({ id }) => id),
    ["AU"],
  );
  assert.deepEqual(unknown.choices.usMajorArea, []);
});

test("current allocation and snapshot dates are independent of historical entries and deduplicated active value", async (t) => {
  const { db, report, select } = await reportingHttp(t);
  await select("fixture-executive");
  const view = await report("from=2026-12-01&metric=active_value");
  assert.deepEqual(
    [
      metric(view, "planned").value,
      metric(view, "active").value,
      metric(view, "on_hold").value,
      metric(view, "open").value,
      metric(view, "unassigned").value,
    ],
    [1, 3, 1, 5, 1],
  );
  assert.deepEqual(ids(view), ["report-opp-active-a", "report-opp-active-b"]);
  assert.equal(metric(view, "active_value").value, 20_000_000);
  assert.equal(metric(view, "at_risk").value, 1 / 3);
  assert.equal(metric(view, "complete").value, 12 / 13);
  const completeness = await report("metric=complete");
  assert.equal(ids(completeness).length, 13);
  const incomplete = completeness.drilldown?.rows.find(
    ({ id }) => id === "report-active-a2",
  );
  assert.equal(incomplete?.kind, "pov");
  assert.equal(incomplete.reconciliation, "complete");
  assert.equal(incomplete.complete, false);
  assert.equal(
    metric(await report("from=&to=&geo=&country=&group=team"), "open").value,
    5,
  );
  const before = await report(`team=${dispatch}&metric=planned`);
  assert.deepEqual(ids(before), ["fixture-pov-lantern"]);
  db.prepare(
    "UPDATE povs SET prime_se_id = ?, team_id = ? WHERE id = 'fixture-pov-lantern'",
  ).run(devon, observatory);
  assert.deepEqual(ids(await report(`team=${dispatch}&metric=planned`)), []);
  assert.deepEqual(
    ids(await report(`team=${observatory}&se=${devon}&metric=planned`)),
    ["fixture-pov-lantern"],
  );
  const effort = await report(`team=${dispatch}&metric=effort&${june}`);
  assert.deepEqual(ids(effort), ["report-effort-riley"]);
  assert.equal(metric(effort, "effort").value, 60);
  assert.deepEqual(
    ids(await report(`team=${observatory}&metric=effort&${june}`)),
    ["report-effort-collab"],
  );
});

test("effort correction preserves captured scope, entry IDs and non-additive product slices", async (t) => {
  const { db, report, select, request } = await reportingHttp(t);
  await select(collaborator);
  assert.deepEqual(ids(await report("metric=open")), []);
  assert.deepEqual(ids(await report("metric=effort")), [
    "report-effort-collab",
  ]);
  db.prepare("UPDATE people SET team_id = ? WHERE id = ?").run(
    dispatch,
    collaborator,
  );
  db.prepare(
    "UPDATE pov_effort SET minutes = 120 WHERE id = 'report-effort-collab'",
  ).run();
  db.prepare("DELETE FROM pov_contributors WHERE se_id = ?").run(collaborator);
  const own = await report("group=pov&metric=effort");
  assert.equal(metric(own, "effort").value, 120);
  const entry = rows(own)[0];
  assert.ok(entry.kind === "effort");
  assert.equal(entry.pov, null);
  assert.equal(entry.team, "Core");
  assert.ok(!JSON.stringify(own).includes("fixture-pov-lantern"));
  assert.equal((await request("/api/povs/fixture-pov-lantern")).status, 404);

  await select("fixture-executive");
  for (const [team, minutes, id] of [
    [dispatch, 60, "report-effort-riley"],
    [observatory, 120, "report-effort-collab"],
  ] as const) {
    const teamReport = await report(`group=team&metric=effort&bucket=${team}`);
    assert.deepEqual(ids(teamReport), [id]);
    assert.equal(teamReport.drilldown?.metric.value, minutes);
  }
  const slice =
    "from=2026-06-12&to=2026-06-12&product=moveworks&product=opaque-product-b&group=product&metric=effort";
  const view = await report(slice);
  const expected = ["report-effort-collab", "report-effort-riley"];
  assert.equal(metric(view, "effort").value, 180);
  assert.deepEqual(ids(view), expected);
  for (const product of ["moveworks", "opaque-product-b"]) {
    const group = view.breakdown.find((row) => row.id === product);
    assert.equal(
      group?.metrics.find((metric) => metric.id === "effort")?.value,
      180,
    );
    assert.deepEqual(ids(await report(`${slice}&bucket=${product}`)), expected);
  }
  assert.deepEqual(ids(await report("from=2026-06-13&metric=effort")), []);
  assert.deepEqual(ids(await report("type=labs&metric=effort")), []);
  await select(observatoryManager);
  const scoped = await report("metric=effort");
  assert.deepEqual(ids(scoped), ["report-effort-collab"]);
  assert.ok(!JSON.stringify(scoped).includes("fixture-pov-lantern"));
  assert.equal((await request("/api/povs/fixture-pov-lantern")).status, 404);
});

test("leadership attention shares the active risk cohort, filters and full-view authorization", async (t) => {
  const { report, select } = await reportingHttp(t);
  await select("fixture-executive");
  const view = await report("from=2030-01-01&metric=at_risk");
  const riskRows = rows(view).filter(
    (row) => row.kind === "pov" && row.atRisk === true,
  );
  assert.deepEqual(
    view.attention.map(({ id }) => id),
    riskRows.map(({ id }) => id),
  );
  assert.deepEqual(view.attention, [
    {
      id: "report-active-a1",
      name: "report-active-a1",
      account: "Fictional Report Account",
      se: "Riley Finch",
      team: "Moveworks",
    },
  ]);
  assert.equal(metric(view, "at_risk").numerator, view.attention.length);
  assert.deepEqual((await report(`team=${observatory}`)).attention, []);
  assert.deepEqual((await report("type=labs")).attention, []);
  await select("fixture-manager");
  assert.deepEqual((await report("")).attention, view.attention);
  await select(observatoryManager);
  assert.deepEqual((await report("")).attention, []);
  await select(collaborator);
  assert.deepEqual((await report("")).attention, []);
});

test("leadership attention is bounded, deterministic and excludes closed, planned and On Hold inventory", async (t) => {
  const { db } = await reportingHttp(t);
  writeTransaction(db, () => {
    for (let i = 0; i < 6; i++) {
      db.prepare(
        "INSERT INTO povs(id, opportunity_id, name, type, lifecycle, prime_se_id, team_id, created_at, updated_at) VALUES (?, 'report-opp-active-a', ?, 'traditional', 'active', ?, ?, '2026-06-15T00:00:00.000Z', '2026-06-15T00:00:00.000Z')",
      ).run(`attention-${i}`, `Attention ${i}`, riley, dispatch);
      db.prepare(
        "INSERT INTO pov_products(pov_id, product_id) VALUES (?, 'moveworks')",
      ).run(`attention-${i}`);
    }
  });
  const reporting = createReporting(reportingStore(db), () => () => ({
    atRisk: true,
    complete: true,
    reconciliation: "complete",
  }));
  const view = reporting.query(
    { id: "fixture-executive", role: "executive", managedTeamIds: [] },
    { group: "team", filters: {} },
  );
  assert.ok(view);
  assert.equal(metric(view, "at_risk").numerator, 9);
  assert.deepEqual(
    view.attention.map(({ id }) => id),
    ["attention-0", "attention-1", "attention-2", "attention-3", "attention-4"],
  );
});

test("calendar-day intervals reject rollover and negatives without losing same-day closure", () => {
  assert.equal(calendarDays("2026-05-02", "2026-05-20"), 18);
  assert.equal(calendarDays("2026-05-02", "2026-05-02"), 0);
  assert.equal(calendarDays("2026-02-30", "2026-03-02"), null);
  assert.equal(calendarDays("2026-06-05", "2026-06-01"), null);
});
