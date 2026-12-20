import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { MOVEWORKS_PRODUCT_ID } from "../src/contracts/pov.ts";
import {
  DatabaseModeError,
  openDatabase,
  readDatabaseInitializedAt,
} from "../src/db/database.ts";

const at = "2026-06-13T10:09:08.000Z";
const later = "2026-07-01T10:09:08.002Z";

function withRawDb(path: string, run: (db: DatabaseSync) => void) {
  const db = new DatabaseSync(path);
  try {
    run(db);
  } finally {
    db.close();
  }
}

function tempPath(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "pov-foundation-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "pov.sqlite");
}

function freshDb(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "pov-foundation-"));
  const db = openDatabase(join(dir, "pov.sqlite"));
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return db;
}

function seedIdentity(db: DatabaseSync) {
  db.exec(`
    INSERT INTO org_scopes(id, geo, country) VALUES ('scope', 'AMS', 'US');
    INSERT INTO teams(id, name, org_scope_id) VALUES
      ('team-a', 'Team A', 'scope'), ('team-b', 'Team B', 'scope');
    INSERT INTO people(id, name, role, team_id) VALUES
      ('se-a', 'SE A', 'se', 'team-a'),
      ('se-b', 'SE B', 'se', 'team-a'),
      ('se-c', 'SE C', 'se', 'team-b'),
      ('manager', 'Manager', 'manager', 'team-a');
    INSERT INTO team_managers(team_id, manager_id) VALUES ('team-a', 'manager');
    INSERT INTO accounts(id, name) VALUES ('account', 'Fictional Account');
    INSERT INTO opportunities(id, name, account_id) VALUES
      ('opportunity', 'Evaluation', 'account'), ('other-opp', 'Other Evaluation', 'account');
  `);
}

function seedPov(
  db: DatabaseSync,
  id: string,
  type: "traditional" | "labs" = "traditional",
  owner: string | null = null,
) {
  db.exec("BEGIN");
  db.prepare(`
    INSERT INTO povs(id, opportunity_id, name, type, prime_se_id, team_id, actual_start_on, created_at, updated_at)
    VALUES (?, 'opportunity', ?, ?, ?, 'team-a', '2026-06-01', ?, ?)
  `).run(id, id, type, owner, at, at);
  db.prepare("INSERT INTO pov_products(pov_id, product_id) VALUES (?, ?)").run(
    id,
    MOVEWORKS_PRODUCT_ID,
  );
  db.exec("COMMIT");
}

test("migration preserves an unversioned legacy database and rejects the wrong mode before touching it", (t) => {
  const path = tempPath(t);
  withRawDb(path, (db) => {
    db.exec(
      "CREATE TABLE app_metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT",
    );
    db.prepare(
      "INSERT INTO app_metadata VALUES ('initialized_at', ?), ('marker', 'keep')",
    ).run(at);
  });

  assert.throws(() => openDatabase(path, "hybrid"), DatabaseModeError);
  withRawDb(path, (db) => {
    assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 0);
    assert.equal(
      db.prepare("SELECT name FROM sqlite_schema WHERE name = 'povs'").get(),
      undefined,
    );
    assert.equal(
      db.prepare("SELECT 1 FROM app_metadata WHERE key = 'source_mode'").get(),
      undefined,
    );
  });

  const migrated = openDatabase(path);
  try {
    assert.equal(readDatabaseInitializedAt(migrated), at);
    assert.equal(
      migrated
        .prepare("SELECT value FROM app_metadata WHERE key = 'marker'")
        .get()?.value,
      "keep",
    );
    assert.equal(
      migrated.prepare("PRAGMA user_version").get()?.user_version,
      2,
    );
    assert.deepEqual(
      migrated
        .prepare("SELECT id, name, vendor, enabled FROM products")
        .all()
        .map((row) => ({ ...row })),
      [
        {
          id: MOVEWORKS_PRODUCT_ID,
          name: "Moveworks",
          vendor: "moveworks",
          enabled: 1,
        },
      ],
    );
    migrated.exec(
      "UPDATE workspace_state SET seed_anchor = '2026-06-01', staged_source_revision = 2 WHERE id = 1",
    );
  } finally {
    migrated.close();
  }

  const reopened = openDatabase(path);
  try {
    const row = reopened
      .prepare(
        "SELECT source_mode, seed_anchor, staged_source_revision FROM workspace_state",
      )
      .get();
    assert.deepEqual(
      { ...row },
      {
        source_mode: "offline",
        seed_anchor: "2026-06-01",
        staged_source_revision: 2,
      },
    );
    assert.equal(readDatabaseInitializedAt(reopened), at);
    assert.deepEqual(reopened.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    reopened.close();
  }
});

test("a late migration failure rolls back DDL, seeds, metadata and version", (t) => {
  const path = tempPath(t);
  withRawDb(path, (db) => {
    db.exec(`
      CREATE TABLE app_metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
      CREATE TABLE workspace_state(legacy_marker TEXT);
      INSERT INTO workspace_state VALUES ('keep');
    `);
    db.prepare("INSERT INTO app_metadata VALUES ('initialized_at', ?)").run(at);
  });

  assert.throws(
    () => openDatabase(path),
    /table workspace_state already exists/,
  );
  withRawDb(path, (db) => {
    assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 0);
    assert.equal(readDatabaseInitializedAt(db), at);
    assert.equal(
      db.prepare("SELECT legacy_marker FROM workspace_state").get()
        ?.legacy_marker,
      "keep",
    );
    assert.equal(
      db
        .prepare(
          "SELECT name FROM sqlite_schema WHERE name IN ('povs', 'products')",
        )
        .get(),
      undefined,
    );
    assert.equal(
      db.prepare("SELECT 1 FROM app_metadata WHERE key = 'source_mode'").get(),
      undefined,
    );
    db.exec("DROP TABLE workspace_state");
  });

  const retried = openDatabase(path);
  try {
    assert.equal(retried.prepare("PRAGMA user_version").get()?.user_version, 2);
    assert.equal(readDatabaseInitializedAt(retried), at);
  } finally {
    retried.close();
  }
});

test("forward-only startup refuses a schema version it does not know", (t) => {
  const path = tempPath(t);
  withRawDb(path, (db) => db.exec("PRAGMA user_version = 3"));
  assert.throws(() => openDatabase(path), /schema version is not supported/);
  withRawDb(path, (db) => {
    assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 3);
    assert.equal(
      db
        .prepare("SELECT 1 FROM sqlite_schema WHERE name = 'app_metadata'")
        .get(),
      undefined,
    );
  });
});

test("a POV needs Moveworks and distinct contributor membership; synthetic staffing never creates CRM facts", (t) => {
  const db = freshDb(t);
  seedIdentity(db);
  assert.throws(
    () =>
      db
        .prepare(`
    INSERT INTO povs(id, opportunity_id, name, type, created_at, updated_at)
    VALUES ('no-product', 'opportunity', 'POV', 'traditional', ?, ?)
  `)
        .run(at, at),
    /FOREIGN KEY/,
  );
  seedPov(db, "pov", "traditional", "se-a");
  assert.throws(
    () => db.exec("DELETE FROM pov_products WHERE pov_id = 'pov'"),
    /FOREIGN KEY/,
  );
  assert.throws(
    () => db.exec("UPDATE products SET enabled = 0 WHERE id = 'moveworks'"),
    /CHECK constraint/,
  );
  assert.throws(
    () => db.exec("DELETE FROM products WHERE id = 'moveworks'"),
    /cannot be removed/,
  );

  const contributor = db.prepare(
    "INSERT INTO pov_contributors(pov_id, se_id, kind, assigned_at) VALUES ('pov', ?, ?, ?)",
  );
  assert.throws(
    () => contributor.run("se-a", "collaborator", at),
    /Prime SE cannot be a contributor/,
  );
  contributor.run("se-b", "servicenow_se", at);
  assert.throws(
    () => contributor.run("se-c", "servicenow_se", at),
    /UNIQUE constraint/,
  );
  contributor.run("se-c", "collaborator", at);
  assert.throws(
    () => db.exec("UPDATE povs SET prime_se_id = 'se-c' WHERE id = 'pov'"),
    /Remove contributor/,
  );

  const mapStaffing = db.prepare(`
    INSERT INTO synthetic_org_mappings(id, opportunity_id, field, person_id, provenance)
    VALUES (?, ?, 'prime_se_id', 'se-a', 'Fictional staffing map')
  `);
  mapStaffing.run("mapping", "opportunity");
  assert.throws(
    () => mapStaffing.run("duplicate", "opportunity"),
    /UNIQUE constraint/,
  );
  assert.throws(() => mapStaffing.run("unknown", "unknown-opp"), /FOREIGN KEY/);
  const crm = db
    .prepare(
      "SELECT prime_se_id, stage, value_cents, outcome, closed_on FROM opportunities WHERE id = 'opportunity'",
    )
    .get();
  assert.deepEqual(
    { ...crm },
    {
      prime_se_id: null,
      stage: null,
      value_cents: null,
      outcome: null,
      closed_on: null,
    },
  );
});

test("closures and effort freeze attribution; assignment history survives unassignment", (t) => {
  const db = freshDb(t);
  seedIdentity(db);
  seedPov(db, "never");
  seedPov(db, "cleared");
  seedPov(db, "win", "traditional", "se-a");
  assert.throws(
    () => db.exec("UPDATE povs SET lifecycle = 'closed' WHERE id = 'never'"),
    /FOREIGN KEY/,
  );
  db.exec("UPDATE povs SET prime_se_id = 'se-a' WHERE id = 'cleared'");
  db.exec("UPDATE povs SET prime_se_id = NULL WHERE id = 'cleared'");
  assert.equal(
    db.prepare("SELECT ever_assigned FROM povs WHERE id = 'cleared'").get()
      ?.ever_assigned,
    1,
  );
  assert.throws(
    () => db.exec("UPDATE povs SET ever_assigned = 0 WHERE id = 'cleared'"),
    /cannot be cleared/,
  );

  const cancel = db.prepare(`
    INSERT INTO pov_closures(pov_id, outcome, completed_on, rationale, recorded_at, recorded_by_id, team_id, actual_start_on)
    VALUES (?, 'cancelled', '2026-06-12', 'Cancelled', ?, 'manager', 'team-a', '2026-06-01')
  `);
  db.exec("BEGIN; UPDATE povs SET lifecycle = 'closed' WHERE id = 'cleared'");
  assert.throws(
    () => cancel.run("cleared", at),
    /must snapshot current POV dates and eligible staffing/,
  );
  db.exec("ROLLBACK");
  db.exec("BEGIN; UPDATE povs SET lifecycle = 'closed' WHERE id = 'never'");
  cancel.run("never", at);
  db.exec("COMMIT");
  assert.equal(
    db
      .prepare(
        "SELECT accountable_se_id FROM pov_closures WHERE pov_id = 'never'",
      )
      .get()?.accountable_se_id,
    null,
  );

  const effort = db.prepare(`
    INSERT INTO pov_effort(id, pov_id, se_id, work_date, minutes, contributor_team_id, created_at, updated_at)
    VALUES (?, 'win', 'se-a', ?, ?, 'team-a', ?, ?)
  `);
  assert.throws(
    () => effort.run("bad-date", "2026-06-31", 90, at, at),
    /CHECK constraint/,
  );
  assert.throws(
    () => effort.run("negative", "2026-06-12", -1, at, at),
    /CHECK constraint/,
  );
  assert.throws(
    () => effort.run("fraction", "2026-06-12", 1.5, at, at),
    /INTEGER column/,
  );
  assert.throws(
    () =>
      effort.run(
        "bad-timestamp",
        "2026-06-12",
        90,
        "2026-02-30T10:09:08.000Z",
        at,
      ),
    /CHECK constraint/,
  );
  effort.run("entry", "2026-06-12", 90, at, at);
  assert.throws(
    () => effort.run("duplicate", "2026-06-12", 90, at, at),
    /UNIQUE constraint/,
  );
  db.exec("UPDATE people SET team_id = 'team-b' WHERE id = 'se-a'");
  db.prepare(
    "UPDATE pov_effort SET minutes = 120, updated_at = ? WHERE id = 'entry'",
  ).run(later);
  assert.throws(
    () =>
      db.exec(
        "UPDATE pov_effort SET contributor_team_id = 'team-b' WHERE id = 'entry'",
      ),
    /cannot change original attribution/,
  );
  assert.throws(
    () => db.exec("DELETE FROM pov_effort WHERE id = 'entry'"),
    /must be corrected in place/,
  );
  assert.equal(
    db
      .prepare("SELECT contributor_team_id FROM pov_effort WHERE id = 'entry'")
      .get()?.contributor_team_id,
    "team-a",
  );

  db.exec(`
    BEGIN;
    UPDATE povs SET lifecycle = 'closed', prime_se_id = 'se-c', team_id = 'team-b' WHERE id = 'win';
    INSERT INTO pov_closures(pov_id, outcome, completed_on, rationale, recorded_at,
      recorded_by_id, accountable_se_id, team_id, actual_start_on, win_on,
      criteria_results_json, acknowledgment_status, supporting_notes)
    VALUES ('win', 'technical_win', '2026-06-12', 'Technical win', '${later}', 'se-c',
      'se-c', 'team-b', '2026-06-01', '2026-06-12', '[{"result":"met"}]', 'pending', 'Recorded at close');
    INSERT INTO activity_events(id, pov_id, actor_id, kind, occurred_at)
    VALUES ('closed', 'win', 'se-c', 'closed', '${later}'),
      ('sync', NULL, NULL, 'sync', '${later}');
    COMMIT;
    INSERT INTO success_criteria(id, pov_id, text, result) VALUES ('criterion', 'win', 'Editable criterion', 'unmet');
    UPDATE povs SET prime_se_id = 'se-a', team_id = 'team-a', actual_start_on = '2026-06-10' WHERE id = 'win';
  `);
  const closure = db
    .prepare(
      "SELECT accountable_se_id, team_id, actual_start_on, criteria_results_json, acknowledgment_status FROM pov_closures WHERE pov_id = 'win'",
    )
    .get();
  assert.deepEqual(
    { ...closure },
    {
      accountable_se_id: "se-c",
      team_id: "team-b",
      actual_start_on: "2026-06-01",
      criteria_results_json: '[{"result":"met"}]',
      acknowledgment_status: "pending",
    },
  );
  assert.throws(
    () =>
      db.exec(
        "UPDATE pov_closures SET acknowledgment_status = 'received' WHERE pov_id = 'win'",
      ),
    /cannot be changed/,
  );
  assert.throws(
    () => db.exec("DELETE FROM pov_closures WHERE pov_id = 'win'"),
    /cannot be removed/,
  );
  assert.throws(
    () =>
      db.exec(
        "UPDATE activity_events SET actor_id = 'se-a' WHERE id = 'closed'",
      ),
    /append-only/,
  );
  assert.throws(
    () => db.exec("DELETE FROM activity_events WHERE id = 'closed'"),
    /cannot be removed/,
  );
  assert.throws(
    () => db.exec("DELETE FROM activity_events WHERE id = 'sync'"),
    /cannot be removed/,
  );
  db.exec("DELETE FROM povs WHERE id = 'win'");
  assert.equal(
    db.prepare("SELECT 1 FROM pov_closures WHERE pov_id = 'win'").get(),
    undefined,
  );
  assert.equal(
    db.prepare("SELECT 1 FROM activity_events WHERE id = 'closed'").get(),
    undefined,
  );
  assert.equal(
    db.prepare("SELECT 1 FROM pov_effort WHERE id = 'entry'").get(),
    undefined,
  );
});

test("request member grouping, grant links, explicit decisions and successful checkpoints use stable keys", (t) => {
  const db = freshDb(t);
  seedIdentity(db);
  seedPov(db, "traditional");
  seedPov(db, "labs", "labs");
  db.exec(`
    INSERT INTO source_records(source_system, external_id, kind, provenance, facts_json, accepted_at)
    VALUES ('eval_instances', 'request', 'eval_request', 'synthetic', '{}', '${at}'),
      ('eval_instances', 'other-request', 'eval_request', 'synthetic', '{}', '${at}'),
      ('eval_instances', 'member-a', 'eval_instance', 'synthetic', '{}', '${at}'),
      ('eval_instances', 'member-b', 'eval_instance', 'synthetic', '{}', '${at}'),
      ('labs', 'grant-a', 'labs_grant', 'synthetic', '{}', '${at}'),
      ('labs', 'grant-b', 'labs_grant', 'synthetic', '{}', '${at}'),
      ('purple_pages', 'plan', 'plan', 'fixture', '{}', '${at}');
    INSERT INTO eval_requests(external_id, status, applicable_platforms_json)
      VALUES ('request', 'ready', '["servicenow","moveworks"]'),
        ('other-request', 'ready', '["servicenow"]');
    INSERT INTO eval_instances(external_id, request_id, platform, status) VALUES
      ('member-a', 'request', 'servicenow', 'ready'), ('member-b', 'request', 'moveworks', 'ready');
    INSERT INTO labs_grants(external_id, sandbox_reference, status) VALUES
      ('grant-a', 'same-sandbox', 'granted'), ('grant-b', 'same-sandbox', 'granted');
    INSERT INTO plan_links(external_id, opportunity_id, linked_at)
      VALUES ('plan', 'opportunity', '${at}');
  `);
  const link = db.prepare(
    "INSERT INTO environment_links(source_system, external_id, pov_id, linked_at) VALUES (?, ?, ?, ?)",
  );
  assert.throws(
    () => link.run("eval_instances", "member-a", "traditional", at),
    /FOREIGN KEY/,
  );
  assert.throws(
    () => link.run("eval_instances", "request", "labs", at),
    /FOREIGN KEY/,
  );
  assert.throws(
    () =>
      db.exec(
        "UPDATE eval_instances SET request_id = 'other-request' WHERE external_id = 'member-a'",
      ),
    /cannot change request/,
  );
  link.run("eval_instances", "request", "traditional", at);
  assert.throws(
    () => link.run("eval_instances", "request", "traditional", at),
    /UNIQUE constraint/,
  );
  link.run("labs", "grant-a", "labs", at);
  link.run("labs", "grant-b", "labs", at);
  assert.equal(
    db
      .prepare(`
    SELECT count(*) AS count FROM eval_instances i JOIN environment_links l
      ON i.request_id = l.eval_request_id WHERE l.pov_id = 'traditional'
  `)
      .get()?.count,
    2,
  );
  assert.equal(
    db
      .prepare(
        "SELECT count(*) AS count FROM environment_links WHERE pov_id = 'labs'",
      )
      .get()?.count,
    2,
  );
  assert.throws(
    () =>
      db.exec(`
    UPDATE plan_links SET opportunity_id = 'other-opp', pov_id = 'traditional' WHERE external_id = 'plan'
  `),
    /FOREIGN KEY/,
  );

  db.exec(`
    DELETE FROM environment_links WHERE source_system = 'labs' AND external_id = 'grant-b';
    INSERT INTO link_decisions(source_system, external_id, disposition, pov_id, actor_id, decided_at, reason)
      VALUES ('labs', 'grant-b', 'unlink', 'labs', 'manager', '${later}', 'Reviewed');
    INSERT INTO sync_runs(id, source_system, source_mode, source_label, status, started_at, finished_at)
      VALUES ('ok', 'purple_pages', 'offline', 'fixture', 'succeeded', '${at}', '${at}'),
        ('failed', 'purple_pages', 'offline', 'fixture', 'failed', '${later}', '${later}');
    INSERT INTO source_sync_state(source_system, last_attempt_id, last_success_id, checkpoint)
      VALUES ('purple_pages', 'failed', 'ok', 'fixture-checkpoint');
  `);
  assert.equal(
    db
      .prepare(
        "SELECT disposition FROM link_decisions WHERE external_id = 'grant-b'",
      )
      .get()?.disposition,
    "unlink",
  );
  assert.throws(
    () => db.exec("UPDATE source_sync_state SET last_success_id = 'failed'"),
    /FOREIGN KEY/,
  );
  assert.equal(
    db.prepare("SELECT checkpoint FROM source_sync_state").get()?.checkpoint,
    "fixture-checkpoint",
  );
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("issue dismissal and notification recurrence preserve separate decisions", (t) => {
  const db = freshDb(t);
  seedIdentity(db);
  seedPov(db, "traditional");
  db.exec(`
    INSERT INTO reconciliation_issues(id, issue_key, kind, source_system, external_id,
      pov_id, details, first_seen_at, last_seen_at)
    VALUES ('issue', 'unmatched:candidate', 'unmatched', 'eval_instances', 'candidate',
      'traditional', 'No accepted source row yet', '${at}', '${at}');
    INSERT INTO risk_rules(id, severity, threshold, routing_json)
    VALUES ('overdue', 'high', 0, '["prime_se","manager"]');
  `);
  assert.throws(
    () =>
      db.exec(
        "UPDATE reconciliation_issues SET status = 'dismissed' WHERE id = 'issue'",
      ),
    /CHECK constraint/,
  );
  db.prepare(`
    UPDATE reconciliation_issues SET status = 'dismissed',
      decided_by_id = 'manager', decided_at = ?, reason = 'Reviewed' WHERE id = 'issue'
  `).run(later);
  const notify = db.prepare(`
    INSERT INTO notifications(id, rule_id, subject_kind, subject_id, recipient_kind, recipient_id,
      condition_signature, occurrence, severity, reason, opened_at)
    VALUES (?, 'overdue', 'pov', 'traditional', 'person', ?,
      'fixed-condition', ?, 'high', 'Overdue', ?)
  `);
  notify.run("first", "manager", 1, at);
  notify.run("other-recipient", "se-a", 1, at);
  assert.throws(
    () => notify.run("duplicate", "manager", 2, at),
    /UNIQUE constraint/,
  );
  db.prepare(`
    UPDATE notifications SET acknowledged_at = ?, acknowledged_by_id = 'manager', resolved_at = ?
    WHERE id = 'first'
  `).run(at, later);
  notify.run("recurrence", "manager", 2, later);
  assert.deepEqual(
    db
      .prepare(
        "SELECT acknowledged_at FROM notifications WHERE recipient_id = 'manager' ORDER BY occurrence",
      )
      .all()
      .map((row) => row.acknowledged_at),
    [at, null],
  );
});
