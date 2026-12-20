import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { populatePlanBackedWorkspace } from "../src/application/plan-backed-population.ts";
import type { HybridMappingSet } from "../src/application/hybrid-mappings.ts";
import { sourceReconciliation } from "../src/application/source-reconciliation.ts";
import {
  initializeSourceWorkspace,
  createWorkspaceSources,
} from "../src/application/workspace-sources.ts";
import { sourceStore } from "../src/db/source-store.ts";
import { workspaceResetConfirmation } from "../src/contracts/source-workspace.ts";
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
async function baseline(path = ":memory:") {
  const db = openDatabase(path, "hybrid");
  await initializeSourceWorkspace(db);
  const mappings = JSON.parse(
    readFileSync(
      new URL("../config/plan-backed-staffing.json", import.meta.url),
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
  writeTransaction(db, () =>
    sourceStore(db).finish("purple_crm", "hybrid", "live", {
      status: "succeeded",
      error: null,
      startedAt: now,
      finishedAt: now,
      processed: 60,
      matched: 60,
      added: 60,
      conflicting: 0,
      unmatched: 0,
    }),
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
        "SELECT * FROM source_records WHERE source_system IN ('purple_crm','purple_pages') ORDER BY source_system, external_id",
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
      "SELECT t.name AS practice, COUNT(*) AS n FROM pov_contributors c JOIN people p ON p.id=c.se_id JOIN teams t ON t.id=p.team_id GROUP BY t.name ORDER BY t.name",
    )
    .all();
  assert.deepEqual(
    practices.map((r) => [r.practice, r.n]),
    [
      ["AI Foundry", 6],
      ["Core", 6],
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
          "SELECT * FROM source_records WHERE source_system IN ('purple_crm','purple_pages') ORDER BY source_system, external_id",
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
test("canonical environments replay and reset without new POVs or authoritative source changes", async (t) => {
  const network = t.mock.method(globalThis, "fetch", () => {
    throw new Error("network_forbidden");
  });
  const { db, mappings } = await baseline();
  t.after(() => db.close());
  writeTransaction(db, () =>
    sourceStore(db).flag(
      { source: "purple_pages", externalId: "known-rejected" },
      {
        kind: "conflicting",
        details: "Ambiguous name pair",
        povId: null,
        opportunityId: null,
      },
      now,
    ),
  );
  const result = populatePlanBackedWorkspace(db, admin, mappings, {
    sourceMode: "hybrid",
    consent: true,
    now,
  });
  const api = createWorkspaceSources(
    db,
    { sourceMode: "hybrid" },
    {
      now: () => now,
      adapters: {
        purple_crm: {
          source: "purple_crm",
          pull: async () => {
            throw new Error("network_forbidden");
          },
        },
        purple_pages: {
          source: "purple_pages",
          pull: async () => {
            throw new Error("network_forbidden");
          },
        },
      },
    },
  );
  const identity = () =>
    JSON.stringify(
      db
        .prepare(
          "SELECT source_system, external_id, pov_id FROM environment_links ORDER BY source_system, external_id",
        )
        .all(),
    );
  const authoritative = () =>
    JSON.stringify(
      db
        .prepare(
          "SELECT * FROM source_records WHERE source_system IN ('purple_crm','purple_pages') ORDER BY source_system, external_id",
        )
        .all(),
    );
  const originalLinks = identity();
  const originalSources = authoritative();
  for (const row of result.assignments) {
    const view = api.povSources(admin, row.povId);
    const pov = registryStore(db).find(row.povId);
    if (pov?.type === "traditional") {
      assert.equal(view.environments.length, 1);
      assert.equal(view.grants.length, 0);
      assert.deepEqual(
        view.environments[0].instances.map((i) => i.platform).sort(),
        ["moveworks", "servicenow"],
      );
      assert.equal(view.environments[0].provenance, "synthetic");
    } else {
      assert.equal(view.environments.length, 0);
      assert.equal(view.grants.length, 1);
      assert.notEqual(view.grants[0].id, view.grants[0].sandboxReference);
      assert.equal(view.grants[0].provenance, "synthetic");
    }
    assert.equal(pov?.teamName, "Moveworks");
  }
  for (const action of ["sync", "replay", "advance"] as const) {
    const view = await api.sync(admin, "eval_instances", action);
    assert.equal(
      view.sources.find((s) => s.source === "eval_instances")?.attempt?.status,
      "succeeded",
    );
    assert.equal(view.requestCount, 12);
    assert.equal(view.instanceCount, 24);
    await api.sync(admin, "labs");
    assert.equal(identity(), originalLinks);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM povs").get()?.n, 24);
  }
  const member = sourceStore(db)
    .all("eval_instances")
    .find((r) => r.kind === "eval_instance");
  assert.ok(member?.kind === "eval_instance");
  const retired = { ...member, status: "retired", retiredOn: now.slice(0, 10) };
  const replacement = {
    ...member,
    key: {
      source: "eval_instances" as const,
      externalId: `${member.key.externalId}:replacement`,
    },
  };
  writeTransaction(db, () =>
    sourceReconciliation(db, admin.id, now).accept([retired, replacement]),
  );
  await api.sync(admin, "eval_instances");
  assert.deepEqual(sourceStore(db).read(retired.key), retired);
  assert.deepEqual(sourceStore(db).read(replacement.key), replacement);
  assert.equal(identity(), originalLinks);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM povs").get()?.n, 24);
  const open = result.assignments.find((row) => {
    const pov = registryStore(db).find(row.povId);
    return pov?.type === "traditional" && pov.lifecycle !== "closed";
  });
  assert.ok(open);
  const request = api.povSources(admin, open.povId).environments[0].request;
  api.resolution(
    admin,
    { source: "eval_instances", externalId: request.externalId },
    { disposition: "unlink", reason: "Incorrect request association" },
    open.povId,
  );
  await api.sync(admin, "eval_instances");
  assert.equal(api.povSources(admin, open.povId).environments.length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM povs").get()?.n, 24);
  const closed = result.assignments.find(
    (row) => registryStore(db).find(row.povId)?.lifecycle === "closed",
  );
  assert.ok(closed);
  const originalRequest = sourceStore(db)
    .all("eval_instances")
    .find(
      (r) => r.kind === "eval_request" && r.canonicalPovId === closed.povId,
    );
  assert.ok(originalRequest?.kind === "eval_request");
  const rejected = writeTransaction(db, () =>
    sourceReconciliation(db, admin.id, now).accept([
      {
        ...originalRequest,
        key: { source: "eval_instances", externalId: "new-closed-request" },
      },
    ]),
  );
  assert.equal(rejected.conflicting, 1);
  assert.equal(
    sourceStore(db).read({
      source: "eval_instances",
      externalId: "new-closed-request",
    }),
    undefined,
  );
  await api.reset(admin, workspaceResetConfirmation);
  assert.equal(identity(), originalLinks);
  assert.equal(authoritative(), originalSources);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM povs").get()?.n, 24);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM eval_requests").get()?.n,
    12,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM eval_instances").get()?.n,
    24,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM labs_grants").get()?.n,
    12,
  );
  assert.equal(
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM reconciliation_issues WHERE external_id='known-rejected' AND status='open'",
      )
      .get()?.n,
    1,
  );
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(network.mock.callCount(), 0);
});

test("late cohort failure rolls back local operations and preserves accepted source records", async (t) => {
  const { db, mappings } = await baseline();
  t.after(() => db.close());
  db.exec(
    "CREATE TRIGGER reject_closure BEFORE INSERT ON pov_closures BEGIN SELECT RAISE(ABORT,'injected_failure'); END",
  );
  const directory = JSON.stringify({
    people: db.prepare("SELECT * FROM people ORDER BY id").all(),
    teams: db.prepare("SELECT * FROM teams ORDER BY id").all(),
    metadata: db.prepare("SELECT * FROM app_metadata ORDER BY key").all(),
    mappings: db
      .prepare("SELECT * FROM synthetic_org_mappings ORDER BY id")
      .all(),
  });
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
  assert.equal(
    JSON.stringify({
      people: db.prepare("SELECT * FROM people ORDER BY id").all(),
      teams: db.prepare("SELECT * FROM teams ORDER BY id").all(),
      metadata: db.prepare("SELECT * FROM app_metadata ORDER BY key").all(),
      mappings: db
        .prepare("SELECT * FROM synthetic_org_mappings ORDER BY id")
        .all(),
    }),
    directory,
  );
});

test("setup CLI refuses a missing outcome directory without populating, then succeeds with a new outcome", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pov-plan-cli-"));
  const path = join(dir, "workspace.sqlite");
  const { db } = await baseline(path);
  db.close();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (out: string) =>
    spawnSync(
      process.execPath,
      [
        fileURLToPath(
          new URL("../scripts/plan-backed-setup.mjs", import.meta.url),
        ),
        "--confirm-local",
        out,
      ],
      {
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          DB_PATH: path,
          SOURCE_MODE: "hybrid",
          HOSTED_DEMO: "false",
        },
        encoding: "utf8",
        timeout: 30000,
      },
    );
  const bad = run(join(dir, "missing", "outcome.json"));
  assert.equal(bad.status, 1);
  let saved = openDatabase(path, "hybrid");
  assert.equal(saved.prepare("SELECT COUNT(*) AS n FROM povs").get()?.n, 0);
  assert.equal(
    saved
      .prepare("SELECT name FROM teams WHERE id='fixture-team-dispatch'")
      .get()?.name,
    "Dispatch SE",
  );
  assert.equal(
    saved
      .prepare(
        "SELECT value FROM app_metadata WHERE key='approved_hybrid_mappings'",
      )
      .get(),
    undefined,
  );
  saved.close();
  const output = join(dir, "outcome.json");
  const good = run(output);
  assert.equal(good.status, 0, good.stderr);
  assert.equal(JSON.parse(readFileSync(output, "utf8")).assignments.length, 24);
  saved = openDatabase(path, "hybrid");
  assert.equal(saved.prepare("SELECT COUNT(*) AS n FROM povs").get()?.n, 24);
  assert.deepEqual(saved.prepare("PRAGMA foreign_key_check").all(), []);
  saved.close();
});
