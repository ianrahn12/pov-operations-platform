import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { migration001 } from "../src/db/migrations/001-foundation.ts";
import { openDatabase } from "../src/db/database.ts";
import {
  initializeSourceWorkspace,
  createWorkspaceSources,
} from "../src/application/workspace-sources.ts";
import {
  importHybridMappings,
  type HybridMappingSet,
} from "../src/application/hybrid-mappings.ts";
import { workspaceResetConfirmation } from "../src/contracts/source-workspace.ts";

test("schema1 Hybrid v1 upgrade preserves existing directory, approval and POV; reset remains atomic and v1-valid", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pov-v1-upgrade-"));
  const path = join(dir, "legacy.sqlite");
  const raw = new DatabaseSync(path);
  raw.exec(
    "CREATE TABLE app_metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL) STRICT; INSERT INTO app_metadata VALUES ('source_mode','hybrid');",
  );
  raw.exec(migration001);
  raw.exec(`
    BEGIN IMMEDIATE;
    UPDATE workspace_state SET source_mode='hybrid',seed_anchor='2026-06-08';
    INSERT INTO org_scopes VALUES ('fixture-scope-dispatch','AMS','US','Commercial'),('fixture-scope-observatory','EMEA','GB',NULL);
    INSERT INTO teams VALUES ('fixture-team-dispatch','Dispatch SE','fixture-scope-dispatch'),('fixture-team-observatory','Observatory SE','fixture-scope-observatory');
    INSERT INTO people VALUES ('fixture-se','Riley Finch','se','fixture-team-dispatch'),('fixture-manager','Morgan Reed','manager','fixture-team-dispatch'),('fixture-executive','Avery Wren','executive',NULL),('fixture-admin','Casey Brook','admin',NULL),('fixture-se-observatory','Devon Star','se','fixture-team-observatory');
    INSERT INTO team_managers VALUES ('fixture-team-dispatch','fixture-manager');
    INSERT INTO accounts(id,name) VALUES ('legacy-account','Legacy Account');
    INSERT INTO opportunities(id,account_id,name) VALUES ('legacy-opp','legacy-account','Legacy Opportunity');
    INSERT INTO povs(id,opportunity_id,name,type,prime_se_id,team_id,created_at,updated_at)
      VALUES ('legacy-pov','legacy-opp','Legacy evaluation','traditional','fixture-se-observatory','fixture-team-observatory','2026-06-15T12:00:00.000Z','2026-06-15T12:00:00.000Z');
    INSERT INTO pov_products VALUES ('legacy-pov','moveworks');
    PRAGMA user_version=1;
    COMMIT;
  `);
  const at = "2026-06-15T12:00:00.000Z";
  const set: HybridMappingSet = {
    version: 1,
    id: "purple-synthetic-staffing-v1",
    approval: {
      status: "approved",
      approvedBy: "Ian",
      approvedOn: "2026-12-20",
      proposal: "tasks/TASK-12/mapping-proposal.md",
      proposalVersion: 1,
    },
    rows: [
      {
        accountId: "legacy-account",
        accountName: "Legacy Account",
        opportunityId: "legacy-opp",
        opportunityName: "Legacy Opportunity",
        teamId: "fixture-team-observatory",
        primeSeId: "fixture-se-observatory",
      },
    ],
  };
  for (const [id, kind, facts] of [
    ["legacy-account", "account", { name: "Legacy Account" }],
    [
      "legacy-opp",
      "opportunity",
      { accountId: "legacy-account", name: "Legacy Opportunity" },
    ],
  ] as const)
    raw
      .prepare(
        "INSERT INTO source_records(source_system,external_id,kind,provenance,facts_json,accepted_at) VALUES ('purple_crm',?,?,'live',?,?)",
      )
      .run(id, kind, JSON.stringify(facts), at);
  raw
    .prepare("INSERT INTO app_metadata VALUES ('approved_hybrid_mappings',?)")
    .run(JSON.stringify({ set, importedBy: "fixture-admin", importedAt: at }));
  for (const field of ["team_id", "prime_se_id"])
    raw
      .prepare(
        "INSERT INTO synthetic_org_mappings(id,opportunity_id,field,person_id,team_id,provenance) VALUES (?,?,?,?,?,?)",
      )
      .run(
        `approved-hybrid:legacy-opp:${field}`,
        "legacy-opp",
        field,
        field === "prime_se_id" ? "fixture-se-observatory" : null,
        field === "team_id" ? "fixture-team-observatory" : null,
        "Legacy approved provenance",
      );
  const directory = (db: DatabaseSync) => ({
    people: db
      .prepare("SELECT id,name,role,team_id FROM people ORDER BY id")
      .all(),
    teams: db.prepare("SELECT * FROM teams ORDER BY id").all(),
    scopes: db.prepare("SELECT * FROM org_scopes ORDER BY id").all(),
    approval: db
      .prepare(
        "SELECT value FROM app_metadata WHERE key='approved_hybrid_mappings'",
      )
      .get(),
  });
  const before = directory(raw);
  const povs = raw.prepare("SELECT * FROM povs").all();
  raw.close();
  const db = openDatabase(path, "hybrid");
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await initializeSourceWorkspace(db);
  assert.deepEqual(directory(db), before);
  assert.deepEqual(db.prepare("SELECT * FROM povs").all(), povs);
  assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 5);
  const admin = {
    id: "fixture-admin",
    role: "admin" as const,
    managedTeamIds: [],
  };
  importHybridMappings(db, admin, set, {
    sourceMode: "hybrid",
    consent: true,
    now: at,
  });
  const api = createWorkspaceSources(
    db,
    { sourceMode: "hybrid" },
    {
      now: () => at,
      adapters: {
        purple_crm: {
          source: "purple_crm",
          async pull() {
            throw new Error("network_forbidden");
          },
        },
        purple_pages: {
          source: "purple_pages",
          async pull() {
            throw new Error("network_forbidden");
          },
        },
      },
    },
  );
  db.exec(
    "CREATE TRIGGER reject_reset BEFORE INSERT ON synthetic_org_mappings BEGIN SELECT RAISE(ABORT,'reset_failure'); END",
  );
  await assert.rejects(
    api.reset(admin, workspaceResetConfirmation),
    /reset_failure/,
  );
  assert.deepEqual(db.prepare("SELECT * FROM povs").all(), povs);
  assert.deepEqual(directory(db), before);
  db.exec("DROP TRIGGER reject_reset");
  await api.reset(admin, workspaceResetConfirmation);
  assert.deepEqual(directory(db), before);
  assert.equal(
    importHybridMappings(db, admin, set, {
      sourceMode: "hybrid",
      consent: true,
      now: at,
    }).status,
    "unchanged",
  );
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});
