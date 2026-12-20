import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import type { DatabaseSync } from "node:sqlite";
import {
  HybridSetupError,
  importHybridMappings,
  mappingMetadataKey,
  parseHybridMappings,
  populationMetadataKey,
} from "../src/application/hybrid-mappings.ts";
import { populateHybridWorkspace } from "../src/application/hybrid-population.ts";
import { createRegistry } from "../src/application/registry.ts";
import { createReporting } from "../src/application/reporting.ts";
import {
  createWorkspaceSources,
  initializeSourceWorkspace,
} from "../src/application/workspace-sources.ts";
import { workspaceResetConfirmation } from "../src/contracts/source-workspace.ts";
import type { SourceRecord } from "../src/contracts/sources.ts";
import { openDatabase } from "../src/db/database.ts";
import { demoSetupStore } from "../src/db/demo-setup-store.ts";
import { registryStore } from "../src/db/registry-store.ts";
import { reportingStore } from "../src/db/reporting-store.ts";
import { runHybridSetup } from "../src/hybrid/runtime.ts";
import { demoBuildVersion } from "../src/demo/version.ts";

const now = "2026-12-20T12:00:00.000Z";
const options = { sourceMode: "hybrid", consent: true, now };
function present<T>(value: T | null | undefined): T {
  assert.ok(value !== null && value !== undefined);
  return value;
}
const admin = {
  id: "fixture-admin",
  role: "admin" as const,
  managedTeamIds: [],
};
const riley = { id: "fixture-se", role: "se" as const, managedTeamIds: [] };
const manifest = () =>
  parseHybridMappings(
    JSON.parse(
      readFileSync(
        new URL("../config/hybrid-staffing.json", import.meta.url),
        "utf8",
      ),
    ),
  );
const rows = (db: DatabaseSync, table: string) =>
  db.prepare(`SELECT * FROM ${table} ORDER BY 1`).all();
const count = (db: DatabaseSync, table: string) =>
  Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n);

async function baseline(path = ":memory:") {
  const db = openDatabase(path, "hybrid");
  await initializeSourceWorkspace(db);
  const set = manifest();
  const accounts = new Map(
    set.rows.map((row, index) => [
      row.accountId,
      {
        kind: "account" as const,
        key: { source: "purple_crm" as const, externalId: row.accountId },
        name: row.accountName,
        provenance: "live" as const,
        geo: (index % 3 === 0 ? "APAC" : index % 3 === 1 ? "EMEA" : "AMS") as
          | "AMS"
          | "EMEA"
          | "APAC",
      },
    ]),
  );
  const records: SourceRecord[] = [
    ...accounts.values(),
    ...set.rows.map((row, index) => ({
      kind: "opportunity" as const,
      key: { source: "purple_crm" as const, externalId: row.opportunityId },
      accountId: row.accountId,
      name: row.opportunityName,
      provenance: "live" as const,
      valueCents: 10000000,
      outcome: (index % 3 === 0
        ? "won"
        : index % 3 === 1
          ? "lost"
          : "pending") as "won" | "lost" | "pending",
      stage: "Mock commercial stage",
      ae: "Fictional account executive",
    })),
  ];
  const sources = createWorkspaceSources(
    db,
    { sourceMode: "hybrid" },
    {
      now: () => now,
      adapters: {
        purple_crm: {
          source: "purple_crm",
          async pull() {
            return { records, nextCheckpoint: "mock-crm-v1" };
          },
        },
        purple_pages: {
          source: "purple_pages",
          async pull() {
            return {
              records: [
                {
                  kind: "plan",
                  key: { source: "purple_pages", externalId: "mock-plan" },
                  provenance: "live",
                  title: "Mock source plan",
                  relationship: {
                    accountId: present(set.rows[0]).accountId,
                    opportunityId: present(set.rows[0]).opportunityId,
                    accountName: present(set.rows[0]).accountName,
                    opportunityName: present(set.rows[0]).opportunityName,
                  },
                  scope: "Authoritative mock source scope",
                  criteria: [
                    { text: "Source criterion must remain unchanged" },
                  ],
                },
              ],
              nextCheckpoint: "mock-pages-v1",
            };
          },
        },
      },
    },
  );
  await sources.sync(admin, "purple_crm");
  await sources.sync(admin, "purple_pages");
  assert.equal(count(db, "opportunities"), 36);
  return { db, set, sources };
}

test("approved manifest contains exactly the reviewed 36 assignments, no manager or dimension inventions", () => {
  const set = manifest();
  assert.deepEqual(set.approval, {
    status: "approved",
    approvedBy: "Ian",
    approvedOn: "2026-12-20",
    proposal: "tasks/TASK-12/mapping-proposal.md",
    proposalVersion: 1,
  });
  assert.equal(set.rows.length, 36);
  assert.equal(new Set(set.rows.map((row) => row.accountId)).size, 24);
  assert.equal(
    set.rows.filter(
      (row) =>
        row.primeSeId === "fixture-se" &&
        row.teamId === "fixture-team-dispatch",
    ).length,
    18,
  );
  assert.equal(
    set.rows.filter(
      (row) =>
        row.primeSeId === "fixture-se-observatory" &&
        row.teamId === "fixture-team-observatory",
    ).length,
    18,
  );
  assert.equal(
    set.rows.filter((row) => row.accountName === "Valemont Signal Works")
      .length,
    2,
  );
});

test("mapping import is admin-only, atomic and replay-safe, preserving CRM and local unassignment", async (t) => {
  const network = t.mock.method(globalThis, "fetch", () => {
    throw Error("network_forbidden");
  });
  const { db, set } = await baseline();
  t.after(() => db.close());
  const before = [
    rows(db, "accounts"),
    rows(db, "opportunities"),
    rows(db, "source_records"),
    rows(db, "source_sync_state"),
  ];
  assert.throws(
    () => importHybridMappings(db, riley, set, options),
    HybridSetupError,
  );
  assert.throws(
    () => importHybridMappings(db, { ...admin, id: riley.id }, set, options),
    HybridSetupError,
  );
  assert.throws(
    () => importHybridMappings(db, admin, set, { ...options, consent: false }),
    HybridSetupError,
  );
  assert.throws(
    () =>
      importHybridMappings(db, admin, set, {
        ...options,
        sourceMode: "offline",
      }),
    HybridSetupError,
  );
  const pending = structuredClone(set);
  (pending.approval as { status: string }).status = "pending";
  assert.throws(
    () => importHybridMappings(db, admin, pending, options),
    HybridSetupError,
  );
  const bad = structuredClone(set);
  present(bad.rows.at(-1)).accountId = "unknown";
  assert.throws(
    () => importHybridMappings(db, admin, bad, options),
    HybridSetupError,
  );
  const wrongPerson = structuredClone(set);
  present(wrongPerson.rows.at(-1)).primeSeId = "fixture-manager";
  assert.throws(
    () => importHybridMappings(db, admin, wrongPerson, options),
    HybridSetupError,
  );
  const wrongTeam = structuredClone(set);
  present(wrongTeam.rows[0]).teamId = "unknown";
  assert.throws(
    () => importHybridMappings(db, admin, wrongTeam, options),
    HybridSetupError,
  );
  const duplicate = structuredClone(set);
  duplicate.rows.push({ ...present(duplicate.rows[0]) });
  assert.throws(
    () => importHybridMappings(db, admin, duplicate, options),
    HybridSetupError,
  );
  assert.equal(count(db, "synthetic_org_mappings"), 0);
  db.prepare(
    "INSERT INTO synthetic_org_mappings(id,opportunity_id,field,person_id,provenance) VALUES('other-map',?,'prime_se_id','fixture-se','Other approval')",
  ).run(present(set.rows[0]).opportunityId);
  assert.throws(
    () => importHybridMappings(db, admin, set, options),
    /unrelated/,
  );
  db.exec("DELETE FROM synthetic_org_mappings WHERE id='other-map'");
  db.exec(
    "CREATE TRIGGER reject_mapping BEFORE INSERT ON synthetic_org_mappings WHEN NEW.field='prime_se_id' BEGIN SELECT RAISE(ABORT,'injected_failure'); END",
  );
  assert.throws(
    () => importHybridMappings(db, admin, set, options),
    /injected_failure/,
  );
  assert.equal(count(db, "synthetic_org_mappings"), 0);
  assert.equal(
    db
      .prepare("SELECT value FROM app_metadata WHERE key=?")
      .get(mappingMetadataKey),
    undefined,
  );
  db.exec("DROP TRIGGER reject_mapping");
  assert.equal(importHybridMappings(db, admin, set, options).mappings, 72);
  const mapped = rows(db, "synthetic_org_mappings");
  assert.ok(
    mapped.every((row) =>
      String(row.provenance).includes("Synthetic staffing, not Purple CRM"),
    ),
  );
  assert.equal(
    importHybridMappings(db, admin, set, options).status,
    "unchanged",
  );
  assert.deepEqual(rows(db, "synthetic_org_mappings"), mapped);
  const eligible = registryStore(db).registrationOpportunities(riley.id);
  assert.equal(eligible.length, 18);
  const registry = createRegistry(registryStore(db), {
    sourceMode: "hybrid",
    now: () => now,
    nextPovId: () => "local-pov",
  });
  registry.register(riley, {
    opportunityId: present(eligible[0]).id,
    name: "Local work",
    type: "traditional",
  });
  registry.assign(admin, "local-pov", null);
  importHybridMappings(db, admin, set, options);
  assert.equal(
    db.prepare("SELECT prime_se_id FROM povs WHERE id='local-pov'").get()
      ?.prime_se_id,
    null,
  );
  assert.deepEqual(
    [
      rows(db, "accounts"),
      rows(db, "opportunities"),
      rows(db, "source_records"),
      rows(db, "source_sync_state"),
    ],
    before,
  );
  assert.equal(network.mock.callCount(), 0);
});

test("population uses normal registration, effort, risk and frozen technical closure; replay does not overwrite", async (t) => {
  const network = t.mock.method(globalThis, "fetch", () => {
    throw Error("network_forbidden");
  });
  const directory = mkdtempSync(join(tmpdir(), "hybrid-population-"));
  const path = join(directory, "workspace.sqlite");
  let { db, set } = await baseline(path);
  t.after(() => {
    if (db.isOpen) db.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const before = [
    rows(db, "accounts"),
    rows(db, "opportunities"),
    rows(db, "source_records"),
    rows(db, "source_sync_state"),
    rows(db, "plan_links"),
  ];
  assert.throws(
    () => populateHybridWorkspace(db, admin, options),
    /Import the approved/,
  );
  importHybridMappings(db, admin, set, options);
  assert.throws(
    () => populateHybridWorkspace(db, riley, options),
    /administrator/,
  );
  assert.throws(
    () => populateHybridWorkspace(db, admin, { ...options, consent: false }),
    /consent/,
  );
  assert.throws(
    () =>
      populateHybridWorkspace(db, admin, { ...options, sourceMode: "offline" }),
    /Offline/,
  );
  db.exec(
    "CREATE TRIGGER reject_population BEFORE INSERT ON pov_effort BEGIN SELECT RAISE(ABORT,'injected_population_failure'); END",
  );
  assert.throws(
    () => populateHybridWorkspace(db, admin, options),
    /injected_population_failure/,
  );
  assert.equal(count(db, "povs"), 0);
  assert.equal(count(db, "activity_events"), 0);
  assert.equal(count(db, "notifications"), 0);
  db.exec("DROP TRIGGER reject_population");
  assert.equal(populateHybridWorkspace(db, admin, options).status, "prepared");
  assert.equal(count(db, "povs"), 36);
  assert.deepEqual(
    db
      .prepare(
        "SELECT lifecycle,COUNT(*) n FROM povs GROUP BY lifecycle ORDER BY lifecycle",
      )
      .all()
      .map((r) => ({ ...r })),
    [
      { lifecycle: "active", n: 12 },
      { lifecycle: "closed", n: 12 },
      { lifecycle: "on_hold", n: 6 },
      { lifecycle: "planned", n: 6 },
    ],
  );
  assert.equal(count(db, "pov_products"), 36);
  const reporting = createReporting(reportingStore(db));
  const report = present(
    reporting.query(admin, { filters: {}, group: "team" }),
  );
  for (const [id, value] of Object.entries({
    open: 24,
    planned: 6,
    active: 12,
    on_hold: 6,
    closures: 12,
    technical_win: 6,
    technical_loss: 6,
    technical_rate: 0.5,
    effort: 3240,
  })) {
    assert.equal(
      report.metrics.find((metric) => metric.id === id)?.value,
      value,
      id,
    );
  }
  const active = present(
    present(
      reporting.query(admin, {
        filters: {},
        group: "team",
        metric: "active",
      }),
    ).drilldown,
  );
  assert.equal(active.rows.length, 12);
  assert.equal(new Set(active.rows.map((row) => row.id)).size, 12);
  assert.ok(
    present(
      present(
        reporting.query(riley, { filters: {}, group: "team", metric: "open" }),
      ).drilldown,
    ).rows.every(
      (row) => row.kind === "pov" && row.team === "AMS Solutions Engineering",
    ),
  );
  assert.equal(count(db, "pov_effort"), 36);
  assert.equal(
    db.prepare("SELECT SUM(minutes) AS n FROM pov_effort").get()?.n,
    3240,
  );
  assert.equal(
    db
      .prepare(
        "SELECT COUNT(*) n FROM povs WHERE manual_risk_reason IS NOT NULL",
      )
      .get()?.n,
    6,
  );
  assert.deepEqual(
    db
      .prepare(
        "SELECT outcome,COUNT(*) n FROM pov_closures GROUP BY outcome ORDER BY outcome",
      )
      .all()
      .map((r) => ({ ...r })),
    [
      { outcome: "technical_loss", n: 6 },
      { outcome: "technical_win", n: 6 },
    ],
  );
  assert.ok(
    rows(db, "pov_closures")
      .filter((row) => row.outcome === "technical_win")
      .every(
        (row) =>
          row.acknowledgment_status === "not_recorded" &&
          String(row.supporting_notes).includes("Synthetic walkthrough"),
      ),
  );
  assert.ok(
    rows(db, "povs").every((row) =>
      String(row.name).startsWith("Synthetic walkthrough"),
    ),
  );
  assert.deepEqual(
    [
      rows(db, "accounts"),
      rows(db, "opportunities"),
      rows(db, "source_records"),
      rows(db, "source_sync_state"),
      rows(db, "plan_links"),
    ],
    before,
  );
  const snapshot = demoSetupStore(db).snapshot();
  assert.equal(populateHybridWorkspace(db, admin, options).status, "unchanged");
  assert.equal(demoSetupStore(db).snapshot(), snapshot);
  assert.throws(
    () =>
      populateHybridWorkspace(db, admin, {
        ...options,
        now: "2026-12-28T12:00:00.000Z",
      }),
    /dates aged/,
  );
  db.close();
  db = openDatabase(path, "hybrid");
  assert.equal(populateHybridWorkspace(db, admin, options).status, "unchanged");
  db.exec("UPDATE povs SET next_steps='User edit' WHERE lifecycle='active'");
  const edited = demoSetupStore(db).snapshot();
  assert.throws(
    () => populateHybridWorkspace(db, admin, options),
    /changed or its dates aged/,
  );
  assert.equal(demoSetupStore(db).snapshot(), edited);
  assert.equal(network.mock.callCount(), 0);
});

test("Offline databases and verified staffing conflicts are refused without mutation", async (t) => {
  const offline = openDatabase(":memory:", "offline");
  await initializeSourceWorkspace(offline);
  t.after(() => offline.close());
  const offlineBefore = demoSetupStore(offline).snapshot();
  assert.throws(
    () => importHybridMappings(offline, admin, manifest(), options),
    /Offline/,
  );
  assert.throws(
    () => populateHybridWorkspace(offline, admin, options),
    /Offline/,
  );
  assert.equal(demoSetupStore(offline).snapshot(), offlineBefore);
  const { db, set } = await baseline();
  t.after(() => db.close());
  importHybridMappings(db, admin, set, options);
  const row = present(set.rows.find((row) => row.primeSeId === "fixture-se"));
  db.prepare(
    "UPDATE opportunities SET prime_se_id='fixture-se-observatory',team_id='fixture-team-observatory' WHERE id=?",
  ).run(row.opportunityId);
  const before = demoSetupStore(db).snapshot();
  assert.throws(
    () => populateHybridWorkspace(db, admin, options),
    /Verified staffing differs/,
  );
  assert.equal(demoSetupStore(db).snapshot(), before);
  assert.equal(count(db, "povs"), 0);
});

test("Hybrid reset restores approved mappings atomically and retains accepted Purple records/checkpoints", async (t) => {
  const network = t.mock.method(globalThis, "fetch", () => {
    throw Error("network_forbidden");
  });
  const { db, set, sources } = await baseline();
  t.after(() => db.close());
  importHybridMappings(db, admin, set, options);
  populateHybridWorkspace(db, admin, options);
  const mapped = rows(db, "synthetic_org_mappings");
  const purple = () =>
    db
      .prepare(
        "SELECT * FROM source_records WHERE source_system LIKE 'purple_%' ORDER BY source_system,external_id",
      )
      .all();
  const freshness = () =>
    db
      .prepare(
        "SELECT * FROM source_sync_state WHERE source_system LIKE 'purple_%' ORDER BY source_system",
      )
      .all();
  const accepted = purple(),
    checkpoints = freshness();
  await sources.reset(admin, workspaceResetConfirmation);
  assert.deepEqual(rows(db, "synthetic_org_mappings"), mapped);
  assert.deepEqual(purple(), accepted);
  assert.deepEqual(freshness(), checkpoints);
  assert.equal(count(db, "pov_effort"), 0);
  assert.equal(count(db, "pov_closures"), 0);
  assert.equal(
    db
      .prepare("SELECT value FROM app_metadata WHERE key=?")
      .get(populationMetadataKey),
    undefined,
  );
  assert.equal(
    registryStore(db).registrationOpportunities(riley.id).length,
    18,
  );
  const before = demoSetupStore(db).snapshot();
  db.exec(
    "CREATE TRIGGER reject_reset_mapping BEFORE INSERT ON synthetic_org_mappings BEGIN SELECT RAISE(ABORT,'reset_mapping_failure'); END",
  );
  await assert.rejects(
    sources.reset(admin, workspaceResetConfirmation),
    /reset_mapping_failure/,
  );
  assert.equal(demoSetupStore(db).snapshot(), before);
  db.exec("DROP TRIGGER reject_reset_mapping");
  assert.equal(populateHybridWorkspace(db, admin, options).status, "prepared");
  assert.equal(count(db, "povs"), 39);
  assert.equal(network.mock.callCount(), 0);
});

test("Hybrid environment sync requires mappings and snapshots staffing on new discoveries", async (t) => {
  const { db, set, sources } = await baseline();
  t.after(() => db.close());
  for (const source of ["eval_instances", "labs"] as const) {
    const result = await sources.sync(admin, source);
    assert.equal(
      result.sources.find((row) => row.source === source)?.attempt?.status,
      "blocked",
    );
    assert.equal(count(db, "povs"), 0);
  }
  importHybridMappings(db, admin, set, options);
  for (const source of ["eval_instances", "labs"] as const) {
    const result = await sources.sync(admin, source);
    assert.equal(
      result.sources.find((row) => row.source === source)?.attempt?.status,
      "succeeded",
    );
  }
  const discoveries = rows(db, "povs");
  assert.ok(discoveries.length > 0);
  for (const pov of discoveries) {
    const mapping = present(
      set.rows.find((row) => row.opportunityId === pov.opportunity_id),
    );
    assert.equal(pov.team_id, mapping.teamId);
    assert.equal(pov.prime_se_id, mapping.primeSeId);
    assert.equal(pov.assignment_origin, "synthetic");
  }
  await sources.sync(admin, "eval_instances", "replay");
  await sources.sync(admin, "labs", "replay");
  assert.deepEqual(rows(db, "povs"), discoveries);
  assert.equal(populateHybridWorkspace(db, admin, options).status, "prepared");
  assert.equal(count(db, "povs"), 36 + discoveries.length);
});

test("population refuses an older unstaffed discovery without retroactive assignment", async (t) => {
  const { db, set } = await baseline();
  t.after(() => db.close());
  db.exec("BEGIN");
  db.prepare(
    "INSERT INTO povs(id,opportunity_id,name,type,created_at,updated_at) VALUES('discovered:eval_instances:legacy',?,'Legacy discovery','traditional',?,?)",
  ).run(present(set.rows[0]).opportunityId, now, now);
  db.exec(
    "INSERT INTO pov_products(pov_id,product_id) VALUES('discovered:eval_instances:legacy','moveworks')",
  );
  db.exec("COMMIT");
  importHybridMappings(db, admin, set, options);
  const before = demoSetupStore(db).snapshot();
  assert.throws(
    () => populateHybridWorkspace(db, admin, options),
    /earlier discovery is unstaffed/,
  );
  assert.equal(demoSetupStore(db).snapshot(), before);
  assert.equal(count(db, "povs"), 1);
  assert.equal(
    db.prepare("SELECT prime_se_id FROM povs").get()?.prime_se_id,
    null,
  );
});

test("CLI guards require mode, consent, absolute initialized target, current build and persistent storage", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "hybrid-cli-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "hybrid.sqlite");
  const { db } = await baseline(path);
  db.close();
  const build = pathToFileURL(join(directory, "build.json"));
  writeFileSync(build, JSON.stringify(demoBuildVersion));
  const env = { SOURCE_MODE: "hybrid", DB_PATH: path };
  const args = ["mappings", "--confirm-approved", "--actor-id=fixture-admin"];
  await assert.rejects(
    runHybridSetup({ ...env, SOURCE_MODE: "offline" }, args, build),
    /Offline/,
  );
  await assert.rejects(
    runHybridSetup(env, ["mappings"], build),
    /confirm-approved/,
  );
  await assert.rejects(
    runHybridSetup({ ...env, DB_PATH: "relative.sqlite" }, args, build),
    /absolute/,
  );
  await assert.rejects(
    runHybridSetup(
      { ...env, DB_PATH: join(directory, "missing.sqlite") },
      args,
      build,
    ),
    /already contain/,
  );
  assert.equal(existsSync(join(directory, "missing.sqlite")), false);
  await assert.rejects(
    runHybridSetup({ ...env, HOSTED_DEMO: "true" }, args, build),
    /persistent storage/,
  );
  writeFileSync(build, "{}");
  await assert.rejects(runHybridSetup(env, args, build), /incompatible/);
  writeFileSync(build, JSON.stringify(demoBuildVersion));
  assert.equal((await runHybridSetup(env, args, build)).status, "imported");
  assert.equal((await runHybridSetup(env, args, build)).status, "unchanged");
  assert.equal(existsSync(`${path}.hybrid-setup.lock`), false);
});
