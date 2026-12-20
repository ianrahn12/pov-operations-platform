import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { populatePlanBackedWorkspace } from "../src/application/plan-backed-population.ts";
import type { HybridMappingSet } from "../src/application/hybrid-mappings.ts";
import { sourceReconciliation } from "../src/application/source-reconciliation.ts";
import { initializeSourceWorkspace } from "../src/application/workspace-sources.ts";
import { createRegistry } from "../src/application/registry.ts";
import { openDatabase } from "../src/db/database.ts";
import { registryStore } from "../src/db/registry-store.ts";
import { writeTransaction } from "../src/db/transactions.ts";
import type { SourceRecord } from "../src/contracts/sources.ts";
const now = "2026-12-20T12:00:00.000Z";
const admin = {
  id: "fixture-admin",
  role: "admin" as const,
  managedTeamIds: [],
};
async function baseline() {
  const db = openDatabase(":memory:", "hybrid");
  await initializeSourceWorkspace(db);
  const mappings = JSON.parse(
    readFileSync(
      new URL("../config/hybrid-staffing.json", import.meta.url),
      "utf8",
    ),
  ) as HybridMappingSet;
  const accounts = [
    ...new Map(
      mappings.rows.map((r) => [
        r.accountId,
        {
          kind: "account" as const,
          key: { source: "purple_crm" as const, externalId: r.accountId },
          provenance: "live" as const,
          name: r.accountName,
        },
      ]),
    ).values(),
  ];
  const opportunities = mappings.rows.map((r) => ({
    kind: "opportunity" as const,
    key: { source: "purple_crm" as const, externalId: r.opportunityId },
    provenance: "live" as const,
    accountId: r.accountId,
    name: r.opportunityName,
    valueCents: 100000,
    stage: "Evaluation",
  }));
  const plans = Array.from({ length: 24 }, (_, i) => {
    const r = mappings.rows[Math.min(i, 22)];
    return {
      kind: "plan" as const,
      key: { source: "purple_pages" as const, externalId: `test-plan-${i}` },
      provenance: "live" as const,
      revision: "r1",
      relationship: {
        accountName: r.accountName,
        opportunityName: r.opportunityName,
      },
      title: "Evaluation plan",
      scope: "Evaluate request routing",
      criteria: [
        {
          sourceId: `source-${i}`,
          text: "Route 9 of 10 requests",
          target: "90%",
          mandatory: true,
        },
      ],
    };
  });
  writeTransaction(db, () =>
    sourceReconciliation(db, admin.id, now).accept([
      ...accounts,
      ...opportunities,
      ...plans,
    ] as SourceRecord[]),
  );
  return { db, mappings };
}
test("24 POV cohort uses accepted sources, exact CRM names and 12/12 staffing through normal use cases", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => {
    throw new Error("network_forbidden");
  });
  const { db, mappings } = await baseline();
  t.after(() => db.close());
  const before = JSON.stringify(
    db
      .prepare(
        "SELECT * FROM source_records ORDER BY source_system, external_id",
      )
      .all(),
  );
  const crmBefore = JSON.stringify(
    db.prepare("SELECT * FROM opportunities ORDER BY id").all(),
  );
  const result = populatePlanBackedWorkspace(db, admin, mappings, {
    sourceMode: "hybrid",
    consent: true,
    now,
  });
  assert.equal(result.assignments.length, 24);
  assert.equal(result.assignments.filter((r) => r.planIds.length).length, 23);
  assert.equal(
    result.assignments.filter((r) => r.planIds.length === 2).length,
    1,
  );
  assert.equal(result.assignments.filter((r) => r.contributorId).length, 12);
  const practices = db
    .prepare(
      "SELECT p.practice, COUNT(*) AS n FROM pov_contributors c JOIN people p ON p.id=c.se_id GROUP BY p.practice ORDER BY p.practice",
    )
    .all();
  assert.deepEqual(
    practices.map((r) => [r.practice, r.n]),
    [
      ["AI Foundry", 6],
      ["Core SE", 6],
    ],
  );
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pov_effort").get()?.n, 36);
  assert.equal(
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM pov_products WHERE product_id='moveworks'",
      )
      .get()?.n,
    24,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM plan_applications").get()?.n,
    23,
  );
  for (const row of result.assignments) {
    const expected = mappings.rows.find(
      (r) => r.opportunityId === row.opportunityId,
    );
    assert.ok(expected);
    assert.equal(
      row.name,
      `${expected.accountName} — ${expected.opportunityName}`,
    );
    assert.equal(row.primarySeId, expected.primeSeId);
    if (row.contributorId) {
      const registry = createRegistry(registryStore(db));
      const actor = {
        id: row.contributorId,
        role: "se" as const,
        managedTeamIds: [],
      };
      const detail = registry.detail(actor, row.povId);
      assert.equal(detail.access, "participation");
      assert.equal(detail.executionEditor, null);
      assert.equal(detail.staffing, null);
    }
  }
  assert.equal(
    JSON.stringify(
      db
        .prepare(
          "SELECT * FROM source_records ORDER BY source_system, external_id",
        )
        .all(),
    ),
    before,
  );
  assert.equal(
    JSON.stringify(db.prepare("SELECT * FROM opportunities ORDER BY id").all()),
    crmBefore,
  );
  assert.throws(
    () =>
      populatePlanBackedWorkspace(db, admin, mappings, {
        sourceMode: "hybrid",
        consent: true,
        now,
      }),
    /local_cohort_requires_empty_registry/,
  );
  assert.equal(fetch.mock.callCount(), 0);
});
test("late cohort failure rolls back local operations and preserves accepted source records", async (t) => {
  const { db, mappings } = await baseline();
  t.after(() => db.close());
  db.exec(
    "CREATE TRIGGER reject_closure BEFORE INSERT ON pov_closures BEGIN SELECT RAISE(ABORT,'injected_failure'); END",
  );
  const sourceCount = db
    .prepare("SELECT COUNT(*) AS n FROM source_records")
    .get()?.n;
  assert.throws(
    () =>
      populatePlanBackedWorkspace(db, admin, mappings, {
        sourceMode: "hybrid",
        consent: true,
        now,
      }),
    /injected_failure/,
  );
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM povs").get()?.n, 0);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM plan_applications").get()?.n,
    0,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM source_records").get()?.n,
    sourceCount,
  );
});
