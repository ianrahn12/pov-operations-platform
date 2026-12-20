import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../src/db/database.ts";
import { registryStore } from "../src/db/registry-store.ts";
import { reportingStore } from "../src/db/reporting-store.ts";
import { writeTransaction } from "../src/db/transactions.ts";
import { seedReportingFixture } from "./reporting-fixture.ts";

test("legacy team labels project consistently without changing directory, mappings, or affiliations", async (t) => {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  await seedReportingFixture(db);
  const snapshot = () =>
    [
      "teams",
      "people",
      "org_scopes",
      "team_managers",
      "synthetic_org_mappings",
      "povs",
      "pov_effort",
      "pov_closures",
    ].map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY 1`).all());
  const before = snapshot();
  const registry = registryStore(db);
  const teamNames = new Map(registry.teams().map(({ id, name }) => [id, name]));
  assert.deepEqual([...teamNames.values()].sort(), ["Core", "Moveworks"]);
  assert.equal(registry.find("fixture-pov-lantern")?.teamName, "Moveworks");
  for (const row of registry.list()) {
    assert.ok(row.teamId);
    assert.equal(row.teamName, teamNames.get(row.teamId));
  }
  for (const row of registry.people()) {
    assert.ok(row.teamId);
    assert.equal(row.teamName, teamNames.get(row.teamId));
  }
  assert.equal(
    registry.contributorDetails("fixture-pov-lantern")[0]?.teamName,
    "Core",
  );
  for (const row of registry.effort()) {
    assert.ok(row.contributorTeamId);
    assert.equal(row.teamName, teamNames.get(row.contributorTeamId));
  }
  assert.equal(
    registry.closure("report-hidden-may-win")?.teamName,
    "Moveworks",
  );
  assert.equal(
    registry.closure("report-visible-june-repeat")?.teamName,
    "Core",
  );
  assert.equal(
    registry.notificationOwner("team", "fixture-team-dispatch"),
    "Moveworks",
  );
  assert.equal(
    registry.notificationOwner("team", "fixture-team-observatory"),
    "Core",
  );
  assert.deepEqual(reportingStore(db).read().teams, teamNames);
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(
    db
      .prepare("SELECT name FROM teams ORDER BY id")
      .all()
      .map(({ name }) => name),
    ["Dispatch SE", "Observatory SE"],
  );
  assert.equal(
    db
      .prepare("SELECT team_id FROM people WHERE id='fixture-se-observatory'")
      .get()?.team_id,
    "fixture-team-observatory",
  );
});

test("only exact unchanged generated POV titles project across registry, effort, and reporting", async (t) => {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  await seedReportingFixture(db);
  const registry = registryStore(db);
  const titles = [
    [
      "fixture-pov-lantern",
      "Lantern Dispatch evaluation",
      "Lantern Moveworks evaluation",
    ],
    [
      "fixture-pov-lantern",
      "Compact demo · Dispatch healthy active",
      "Moveworks healthy active",
    ],
    [
      "discovered:labs:fixture-grant-kite-a",
      "Compact demo · Observatory Technical Win (CRM won)",
      "Core Technical Win (CRM won)",
    ],
    [
      "discovered:labs:fixture-grant-kite-b",
      "Compact demo · Observatory active at risk",
      "Core active at risk",
    ],
    [
      "discovered:labs:compact-demo-orbit-grant-v1",
      "Compact demo · Mill Technical Win (CRM lost)",
      "Mill Technical Win (CRM lost)",
    ],
    [
      "compact-demo:lantern-technical-win-v1",
      "Compact demo · Dispatch Technical Win (CRM pending)",
      "Moveworks Technical Win (CRM pending)",
    ],
    [
      "compact-demo:lantern-technical-loss-v1",
      "Compact demo · Dispatch Technical Loss",
      "Moveworks Technical Loss",
    ],
  ];
  const insert =
    db.prepare(`INSERT OR IGNORE INTO povs(id, opportunity_id, name, type, created_at, updated_at)
    SELECT ?, opportunity_id, ?, type, created_at, updated_at FROM povs WHERE id='fixture-pov-lantern'`);
  const insertPov = (id: string, name: string) =>
    writeTransaction(db, () => {
      insert.run(id, name);
      db.prepare(
        "INSERT OR IGNORE INTO pov_products(pov_id, product_id) VALUES (?, 'moveworks')",
      ).run(id);
    });
  for (const [id, original, expected] of titles) {
    assert.ok(id && original && expected);
    insertPov(id, original);
    db.prepare("UPDATE povs SET name=? WHERE id=?").run(original, id);
    assert.equal(registry.find(id)?.name, expected);
    assert.equal(
      registry.list().find((pov) => pov.povId === id)?.name,
      expected,
    );
    assert.equal(
      reportingStore(db)
        .read()
        .povs.find((pov) => pov.id === id)?.name,
      expected,
    );
    if (id === "fixture-pov-lantern")
      assert.equal(registry.effort(id)[0]?.povName, expected);
    assert.equal(
      db.prepare("SELECT name FROM povs WHERE id=?").get(id)?.name,
      original,
    );
    const edited = `${original} (edited)`;
    db.prepare("UPDATE povs SET name=? WHERE id=?").run(edited, id);
    assert.equal(registry.find(id)?.name, edited);
    assert.equal(
      reportingStore(db)
        .read()
        .povs.find((pov) => pov.id === id)?.name,
      edited,
    );
    insertPov(`user:${id}:${original}`, original);
    assert.equal(registry.find(`user:${id}:${original}`)?.name, original);
  }
  for (const original of ["Dispatch Helpdesk", "Copper Kite Observatory"]) {
    db.prepare("UPDATE povs SET name=? WHERE id='fixture-pov-lantern'").run(
      original,
    );
    assert.equal(registry.find("fixture-pov-lantern")?.name, original);
  }
});
