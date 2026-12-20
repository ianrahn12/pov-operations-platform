const date = (column: string) =>
  `CHECK (date(${column}, '+0 days') IS ${column})`;
const timestamp = (column: string) =>
  `CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', ${column}, '+0 seconds') IS ${column})`;
const sourceSystem = "('purple_crm', 'purple_pages', 'eval_instances', 'labs')";

export const migration001 = `
  CREATE TABLE org_scopes (
    id TEXT PRIMARY KEY,
    geo TEXT CHECK (geo IN ('AMS', 'EMEA', 'APAC')),
    country TEXT,
    us_major_area TEXT
  ) STRICT;

  CREATE TABLE teams (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    org_scope_id TEXT REFERENCES org_scopes(id)
  ) STRICT;

  CREATE TABLE people (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('se', 'manager', 'executive', 'admin')),
    team_id TEXT REFERENCES teams(id)
  ) STRICT;

  CREATE TABLE team_managers (
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    manager_id TEXT NOT NULL REFERENCES people(id),
    PRIMARY KEY (team_id, manager_id)
  ) STRICT;

  CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    ae TEXT,
    geo TEXT CHECK (geo IN ('AMS', 'EMEA', 'APAC')),
    country TEXT,
    us_major_area TEXT
  ) STRICT;

  CREATE TABLE opportunities (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id),
    name TEXT NOT NULL,
    ae TEXT,
    stage TEXT,
    value_cents INTEGER,
    notes_json TEXT CHECK (json_type(notes_json) = 'array'),
    outcome TEXT CHECK (outcome IN ('pending', 'won', 'lost')),
    closed_won_cents INTEGER,
    closed_on TEXT ${date("closed_on")},
    forecast_close_on TEXT ${date("forecast_close_on")},
    prime_se_id TEXT REFERENCES people(id),
    team_id TEXT REFERENCES teams(id)
  ) STRICT;

  CREATE INDEX opportunities_by_account ON opportunities(account_id);

  CREATE TABLE synthetic_org_mappings (
    id TEXT PRIMARY KEY,
    account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
    opportunity_id TEXT REFERENCES opportunities(id) ON DELETE CASCADE,
    field TEXT NOT NULL CHECK (field IN ('prime_se_id', 'team_id', 'geo', 'country', 'us_major_area')),
    person_id TEXT REFERENCES people(id),
    team_id TEXT REFERENCES teams(id),
    dimension_value TEXT,
    provenance TEXT NOT NULL CHECK (length(trim(provenance)) > 0),
    CHECK ((account_id IS NULL) <> (opportunity_id IS NULL)),
    CHECK (
      (field = 'prime_se_id' AND person_id IS NOT NULL AND team_id IS NULL AND dimension_value IS NULL)
      OR (field = 'team_id' AND team_id IS NOT NULL AND person_id IS NULL AND dimension_value IS NULL)
      OR (field IN ('geo', 'country', 'us_major_area') AND dimension_value IS NOT NULL
          AND person_id IS NULL AND team_id IS NULL)
    ),
    CHECK (field <> 'geo' OR dimension_value IN ('AMS', 'EMEA', 'APAC'))
  ) STRICT;

  CREATE UNIQUE INDEX synthetic_mapping_by_account ON synthetic_org_mappings(account_id, field)
    WHERE account_id IS NOT NULL;
  CREATE UNIQUE INDEX synthetic_mapping_by_opportunity ON synthetic_org_mappings(opportunity_id, field)
    WHERE opportunity_id IS NOT NULL;

  CREATE TABLE products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    vendor TEXT NOT NULL CHECK (vendor IN ('moveworks', 'servicenow')),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    CHECK (
      (id = 'moveworks' AND name = 'Moveworks' AND vendor = 'moveworks' AND enabled = 1)
      OR (id <> 'moveworks' AND vendor = 'servicenow')
    )
  ) STRICT;

  INSERT INTO products(id, name, vendor) VALUES ('moveworks', 'Moveworks', 'moveworks');

  CREATE TRIGGER products_keep_moveworks_delete BEFORE DELETE ON products
    WHEN OLD.id = 'moveworks'
    BEGIN SELECT RAISE(ABORT, 'Moveworks cannot be removed'); END;

  CREATE TRIGGER products_keep_moveworks_id BEFORE UPDATE OF id ON products
    WHEN OLD.id = 'moveworks' AND NEW.id <> OLD.id
    BEGIN SELECT RAISE(ABORT, 'Moveworks ID cannot change'); END;

  CREATE TABLE povs (
    id TEXT PRIMARY KEY,
    opportunity_id TEXT NOT NULL REFERENCES opportunities(id),
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('traditional', 'labs')),
    lifecycle TEXT NOT NULL DEFAULT 'planned' CHECK (lifecycle IN ('planned', 'active', 'on_hold', 'closed')),
    prime_se_id TEXT REFERENCES people(id),
    team_id TEXT REFERENCES teams(id),
    assignment_origin TEXT CHECK (assignment_origin IN ('verified', 'synthetic', 'local')),
    ever_assigned INTEGER NOT NULL DEFAULT 0 CHECK (ever_assigned IN (0, 1)),
    planned_start_on TEXT ${date("planned_start_on")},
    actual_start_on TEXT ${date("actual_start_on")},
    target_completion_on TEXT ${date("target_completion_on")},
    scope TEXT,
    next_steps TEXT,
    risks TEXT,
    meaningful_updated_at TEXT ${timestamp("meaningful_updated_at")},
    manual_risk_reason TEXT,
    manual_risk_at TEXT ${timestamp("manual_risk_at")},
    manual_risk_by_id TEXT REFERENCES people(id),
    created_at TEXT NOT NULL ${timestamp("created_at")},
    updated_at TEXT NOT NULL ${timestamp("updated_at")},
    required_product_id TEXT GENERATED ALWAYS AS ('moveworks') VIRTUAL,
    closure_pov_id TEXT GENERATED ALWAYS AS (CASE WHEN lifecycle = 'closed' THEN id END) VIRTUAL,
    UNIQUE (id, opportunity_id),
    UNIQUE (id, type),
    CHECK (
      (manual_risk_reason IS NULL AND manual_risk_at IS NULL AND manual_risk_by_id IS NULL)
      OR (manual_risk_reason IS NOT NULL AND length(trim(manual_risk_reason)) > 0
          AND manual_risk_at IS NOT NULL AND manual_risk_by_id IS NOT NULL)
    ),
    FOREIGN KEY (id, required_product_id) REFERENCES pov_products(pov_id, product_id)
      DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY (closure_pov_id) REFERENCES pov_closures(pov_id)
      DEFERRABLE INITIALLY DEFERRED
  ) STRICT;

  CREATE INDEX povs_by_opportunity ON povs(opportunity_id);
  CREATE INDEX povs_by_team ON povs(team_id);
  CREATE INDEX povs_by_prime_se ON povs(prime_se_id);

  CREATE TRIGGER povs_track_first_assignment AFTER INSERT ON povs
    WHEN NEW.prime_se_id IS NOT NULL AND NEW.ever_assigned = 0
    BEGIN UPDATE povs SET ever_assigned = 1 WHERE id = NEW.id; END;

  CREATE TRIGGER povs_track_later_assignment AFTER UPDATE OF prime_se_id ON povs
    WHEN NEW.prime_se_id IS NOT NULL AND NEW.ever_assigned = 0
    BEGIN UPDATE povs SET ever_assigned = 1 WHERE id = NEW.id; END;

  CREATE TRIGGER povs_retain_assignment_history BEFORE UPDATE OF ever_assigned ON povs
    WHEN OLD.ever_assigned = 1 AND NEW.ever_assigned = 0
    BEGIN SELECT RAISE(ABORT, 'POV assignment history cannot be cleared'); END;

  CREATE TABLE pov_products (
    pov_id TEXT NOT NULL REFERENCES povs(id) ON DELETE CASCADE,
    product_id TEXT NOT NULL REFERENCES products(id),
    PRIMARY KEY (pov_id, product_id)
  ) STRICT;

  CREATE TABLE success_criteria (
    id TEXT PRIMARY KEY,
    pov_id TEXT NOT NULL REFERENCES povs(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    target TEXT,
    mandatory INTEGER NOT NULL DEFAULT 0 CHECK (mandatory IN (0, 1)),
    result TEXT,
    evidence TEXT,
    position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0)
  ) STRICT;

  CREATE INDEX success_criteria_by_pov ON success_criteria(pov_id, position);

  CREATE TABLE pov_contributors (
    pov_id TEXT NOT NULL REFERENCES povs(id) ON DELETE CASCADE,
    se_id TEXT NOT NULL REFERENCES people(id),
    kind TEXT NOT NULL CHECK (kind IN ('servicenow_se', 'collaborator')),
    assigned_at TEXT NOT NULL ${timestamp("assigned_at")},
    PRIMARY KEY (pov_id, se_id)
  ) STRICT;

  CREATE UNIQUE INDEX pov_contributors_one_servicenow_se ON pov_contributors(pov_id)
    WHERE kind = 'servicenow_se';

  CREATE TRIGGER pov_contributors_no_prime_insert BEFORE INSERT ON pov_contributors
    WHEN EXISTS (SELECT 1 FROM povs WHERE id = NEW.pov_id AND prime_se_id = NEW.se_id)
    BEGIN SELECT RAISE(ABORT, 'Prime SE cannot be a contributor on the same POV'); END;

  CREATE TRIGGER pov_contributors_no_prime_update BEFORE UPDATE OF pov_id, se_id ON pov_contributors
    WHEN EXISTS (SELECT 1 FROM povs WHERE id = NEW.pov_id AND prime_se_id = NEW.se_id)
    BEGIN SELECT RAISE(ABORT, 'Prime SE cannot be a contributor on the same POV'); END;

  CREATE TRIGGER povs_prime_not_contributor BEFORE UPDATE OF prime_se_id ON povs
    WHEN EXISTS (SELECT 1 FROM pov_contributors WHERE pov_id = NEW.id AND se_id = NEW.prime_se_id)
    BEGIN SELECT RAISE(ABORT, 'Remove contributor membership before assigning prime SE'); END;

  CREATE TABLE pov_effort (
    id TEXT PRIMARY KEY,
    pov_id TEXT NOT NULL REFERENCES povs(id) ON DELETE CASCADE,
    se_id TEXT NOT NULL REFERENCES people(id),
    work_date TEXT NOT NULL ${date("work_date")},
    minutes INTEGER NOT NULL CHECK (minutes >= 0),
    contributor_team_id TEXT REFERENCES teams(id),
    created_at TEXT NOT NULL ${timestamp("created_at")},
    updated_at TEXT NOT NULL ${timestamp("updated_at")},
    UNIQUE (pov_id, se_id, work_date)
  ) STRICT;

  CREATE INDEX pov_effort_by_date ON pov_effort(work_date, contributor_team_id, se_id);

  CREATE TRIGGER pov_effort_keep_attribution BEFORE UPDATE ON pov_effort
    WHEN OLD.id IS NOT NEW.id OR OLD.pov_id IS NOT NEW.pov_id OR OLD.se_id IS NOT NEW.se_id
      OR OLD.work_date IS NOT NEW.work_date OR OLD.contributor_team_id IS NOT NEW.contributor_team_id
      OR OLD.created_at IS NOT NEW.created_at
    BEGIN SELECT RAISE(ABORT, 'Effort corrections cannot change original attribution'); END;

  CREATE TRIGGER pov_effort_keep_entry BEFORE DELETE ON pov_effort
    WHEN EXISTS (SELECT 1 FROM povs WHERE id = OLD.pov_id)
    BEGIN SELECT RAISE(ABORT, 'Effort entries must be corrected in place'); END;

  CREATE TABLE pov_closures (
    pov_id TEXT PRIMARY KEY REFERENCES povs(id) ON DELETE CASCADE,
    outcome TEXT NOT NULL CHECK (outcome IN ('technical_win', 'technical_loss', 'inconclusive', 'cancelled')),
    completed_on TEXT NOT NULL ${date("completed_on")},
    rationale TEXT NOT NULL CHECK (length(trim(rationale)) > 0),
    recorded_at TEXT NOT NULL ${timestamp("recorded_at")},
    recorded_by_id TEXT NOT NULL REFERENCES people(id),
    accountable_se_id TEXT REFERENCES people(id),
    team_id TEXT NOT NULL REFERENCES teams(id),
    actual_start_on TEXT ${date("actual_start_on")},
    win_on TEXT ${date("win_on")},
    criteria_results_json TEXT CHECK (json_type(criteria_results_json) = 'array'),
    acknowledgment_status TEXT CHECK (acknowledgment_status IN ('received', 'pending', 'not_recorded')),
    acknowledgment_evidence TEXT,
    supporting_notes TEXT,
    objections TEXT,
    commercial_next_steps TEXT,
    CHECK (accountable_se_id IS NOT NULL OR outcome = 'cancelled'),
    CHECK (
      (outcome = 'technical_win' AND win_on IS NOT NULL
          AND criteria_results_json IS NOT NULL AND acknowledgment_status IS NOT NULL)
      OR (outcome <> 'technical_win' AND win_on IS NULL AND criteria_results_json IS NULL
          AND acknowledgment_status IS NULL AND acknowledgment_evidence IS NULL
          AND supporting_notes IS NULL AND objections IS NULL AND commercial_next_steps IS NULL)
    )
  ) STRICT;

  CREATE INDEX pov_closures_by_completion ON pov_closures(completed_on, team_id, accountable_se_id);
  CREATE INDEX pov_closures_by_win ON pov_closures(win_on) WHERE win_on IS NOT NULL;

  CREATE TRIGGER pov_closures_snapshot_current_assignment BEFORE INSERT ON pov_closures
    WHEN NOT EXISTS (
      SELECT 1 FROM povs WHERE id = NEW.pov_id AND lifecycle = 'closed'
        AND prime_se_id IS NEW.accountable_se_id AND team_id = NEW.team_id
        AND actual_start_on IS NEW.actual_start_on
        AND (NEW.accountable_se_id IS NOT NULL OR ever_assigned = 0)
    )
    BEGIN SELECT RAISE(ABORT, 'Closure must snapshot current POV dates and eligible staffing'); END;

  CREATE TRIGGER pov_closures_immutable BEFORE UPDATE ON pov_closures
    BEGIN SELECT RAISE(ABORT, 'Closure snapshot cannot be changed'); END;

  CREATE TRIGGER pov_closures_keep_snapshot BEFORE DELETE ON pov_closures
    WHEN EXISTS (SELECT 1 FROM povs WHERE id = OLD.pov_id)
    BEGIN SELECT RAISE(ABORT, 'Closure snapshot cannot be removed from its POV'); END;

  CREATE TRIGGER povs_no_reopen BEFORE UPDATE OF lifecycle ON povs
    WHEN OLD.lifecycle = 'closed' AND NEW.lifecycle <> 'closed'
    BEGIN SELECT RAISE(ABORT, 'Closed POV cannot be reopened'); END;

  CREATE TABLE source_records (
    source_system TEXT NOT NULL,
    external_id TEXT NOT NULL CHECK (length(external_id) > 0),
    kind TEXT NOT NULL,
    provenance TEXT NOT NULL CHECK (provenance IN ('live', 'fixture', 'synthetic')),
    revision TEXT,
    facts_json TEXT NOT NULL CHECK (json_type(facts_json) = 'object'),
    accepted_at TEXT NOT NULL ${timestamp("accepted_at")},
    PRIMARY KEY (source_system, external_id),
    UNIQUE (source_system, external_id, kind),
    CHECK (
      (source_system = 'purple_crm' AND kind IN ('account', 'opportunity'))
      OR (source_system = 'purple_pages' AND kind = 'plan')
      OR (source_system = 'eval_instances' AND kind IN ('eval_request', 'eval_instance'))
      OR (source_system = 'labs' AND kind = 'labs_grant')
    )
  ) STRICT;

  CREATE TABLE eval_requests (
    external_id TEXT PRIMARY KEY,
    source_system TEXT GENERATED ALWAYS AS ('eval_instances') VIRTUAL,
    kind TEXT GENERATED ALWAYS AS ('eval_request') VIRTUAL,
    status TEXT NOT NULL,
    requested_on TEXT ${date("requested_on")},
    applicable_platforms_json TEXT NOT NULL CHECK (json_type(applicable_platforms_json) = 'array'),
    FOREIGN KEY (source_system, external_id, kind)
      REFERENCES source_records(source_system, external_id, kind) ON DELETE CASCADE
  ) STRICT;

  CREATE TABLE eval_instances (
    external_id TEXT PRIMARY KEY,
    source_system TEXT GENERATED ALWAYS AS ('eval_instances') VIRTUAL,
    kind TEXT GENERATED ALWAYS AS ('eval_instance') VIRTUAL,
    request_id TEXT NOT NULL REFERENCES eval_requests(external_id),
    platform TEXT NOT NULL CHECK (platform IN ('servicenow', 'moveworks')),
    status TEXT NOT NULL,
    provisioned_on TEXT ${date("provisioned_on")},
    retired_on TEXT ${date("retired_on")},
    FOREIGN KEY (source_system, external_id, kind)
      REFERENCES source_records(source_system, external_id, kind) ON DELETE CASCADE
  ) STRICT;

  CREATE INDEX eval_instances_by_request ON eval_instances(request_id, platform);

  CREATE TRIGGER eval_instances_keep_request BEFORE UPDATE OF request_id ON eval_instances
    WHEN OLD.request_id <> NEW.request_id
    BEGIN SELECT RAISE(ABORT, 'Accepted Eval Instance cannot change request'); END;

  CREATE TABLE labs_grants (
    external_id TEXT PRIMARY KEY,
    source_system TEXT GENERATED ALWAYS AS ('labs') VIRTUAL,
    kind TEXT GENERATED ALWAYS AS ('labs_grant') VIRTUAL,
    sandbox_reference TEXT,
    status TEXT NOT NULL,
    granted_on TEXT ${date("granted_on")},
    ends_on TEXT ${date("ends_on")},
    FOREIGN KEY (source_system, external_id, kind)
      REFERENCES source_records(source_system, external_id, kind) ON DELETE CASCADE
  ) STRICT;

  CREATE TABLE plan_links (
    external_id TEXT PRIMARY KEY,
    source_system TEXT GENERATED ALWAYS AS ('purple_pages') VIRTUAL,
    kind TEXT GENERATED ALWAYS AS ('plan') VIRTUAL,
    opportunity_id TEXT NOT NULL REFERENCES opportunities(id),
    pov_id TEXT,
    linked_at TEXT NOT NULL ${timestamp("linked_at")},
    FOREIGN KEY (source_system, external_id, kind)
      REFERENCES source_records(source_system, external_id, kind) ON DELETE CASCADE,
    FOREIGN KEY (pov_id, opportunity_id) REFERENCES povs(id, opportunity_id) ON DELETE CASCADE
  ) STRICT;

  CREATE INDEX plan_links_by_pov ON plan_links(pov_id);

  CREATE TABLE environment_links (
    source_system TEXT NOT NULL CHECK (source_system IN ('eval_instances', 'labs')),
    external_id TEXT NOT NULL,
    eval_request_id TEXT GENERATED ALWAYS AS (
      CASE WHEN source_system = 'eval_instances' THEN external_id END
    ) VIRTUAL REFERENCES eval_requests(external_id) ON DELETE CASCADE,
    labs_grant_id TEXT GENERATED ALWAYS AS (
      CASE WHEN source_system = 'labs' THEN external_id END
    ) VIRTUAL REFERENCES labs_grants(external_id) ON DELETE CASCADE,
    pov_id TEXT NOT NULL,
    pov_type TEXT GENERATED ALWAYS AS (
      CASE source_system WHEN 'eval_instances' THEN 'traditional' ELSE 'labs' END
    ) VIRTUAL,
    linked_at TEXT NOT NULL ${timestamp("linked_at")},
    PRIMARY KEY (source_system, external_id),
    FOREIGN KEY (pov_id, pov_type) REFERENCES povs(id, type) ON DELETE CASCADE
  ) STRICT;

  CREATE INDEX environment_links_by_pov ON environment_links(pov_id);

  CREATE TABLE link_decisions (
    source_system TEXT NOT NULL CHECK (source_system IN ('purple_pages', 'eval_instances', 'labs')),
    external_id TEXT NOT NULL,
    disposition TEXT NOT NULL CHECK (disposition IN ('link', 'unlink', 'dismiss')),
    pov_id TEXT REFERENCES povs(id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL REFERENCES people(id),
    decided_at TEXT NOT NULL ${timestamp("decided_at")},
    reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
    CHECK (disposition <> 'link' OR pov_id IS NOT NULL),
    PRIMARY KEY (source_system, external_id)
  ) STRICT;

  CREATE TABLE sync_runs (
    id TEXT PRIMARY KEY,
    source_system TEXT NOT NULL CHECK (source_system IN ${sourceSystem}),
    source_mode TEXT NOT NULL CHECK (source_mode IN ('offline', 'hybrid')),
    source_label TEXT NOT NULL CHECK (source_label IN ('live', 'fixture', 'synthetic')),
    status TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'blocked')),
    started_at TEXT NOT NULL ${timestamp("started_at")},
    finished_at TEXT ${timestamp("finished_at")},
    processed_count INTEGER NOT NULL DEFAULT 0 CHECK (processed_count >= 0),
    matched_count INTEGER NOT NULL DEFAULT 0 CHECK (matched_count >= 0),
    new_count INTEGER NOT NULL DEFAULT 0 CHECK (new_count >= 0),
    unmatched_count INTEGER NOT NULL DEFAULT 0 CHECK (unmatched_count >= 0),
    conflicting_count INTEGER NOT NULL DEFAULT 0 CHECK (conflicting_count >= 0),
    sanitized_error TEXT,
    CHECK ((status = 'running') = (finished_at IS NULL)),
    UNIQUE (id, source_system),
    UNIQUE (id, source_system, status)
  ) STRICT;

  CREATE INDEX sync_runs_by_source ON sync_runs(source_system, started_at);

  CREATE TABLE source_sync_state (
    source_system TEXT PRIMARY KEY CHECK (source_system IN ${sourceSystem}),
    last_attempt_id TEXT NOT NULL,
    last_success_id TEXT,
    success_status TEXT GENERATED ALWAYS AS ('succeeded') VIRTUAL,
    checkpoint TEXT,
    FOREIGN KEY (last_attempt_id, source_system) REFERENCES sync_runs(id, source_system),
    FOREIGN KEY (last_success_id, source_system, success_status)
      REFERENCES sync_runs(id, source_system, status),
    CHECK (checkpoint IS NULL OR last_success_id IS NOT NULL)
  ) STRICT;

  CREATE TABLE reconciliation_issues (
    id TEXT PRIMARY KEY,
    issue_key TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
    source_system TEXT CHECK (source_system IN ${sourceSystem}),
    external_id TEXT,
    pov_id TEXT REFERENCES povs(id) ON DELETE CASCADE,
    opportunity_id TEXT REFERENCES opportunities(id),
    details TEXT NOT NULL,
    first_seen_at TEXT NOT NULL ${timestamp("first_seen_at")},
    last_seen_at TEXT NOT NULL ${timestamp("last_seen_at")},
    decided_by_id TEXT REFERENCES people(id),
    decided_at TEXT ${timestamp("decided_at")},
    disposition TEXT,
    reason TEXT,
    CHECK ((source_system IS NULL) = (external_id IS NULL)),
    CHECK (status <> 'dismissed' OR
      (decided_by_id IS NOT NULL AND decided_at IS NOT NULL AND reason IS NOT NULL AND length(trim(reason)) > 0))
  ) STRICT;

  CREATE INDEX reconciliation_issues_by_pov ON reconciliation_issues(pov_id, status);

  CREATE TABLE activity_events (
    id TEXT PRIMARY KEY,
    pov_id TEXT REFERENCES povs(id) ON DELETE CASCADE,
    actor_id TEXT REFERENCES people(id),
    kind TEXT NOT NULL,
    occurred_at TEXT NOT NULL ${timestamp("occurred_at")},
    source_system TEXT CHECK (source_system IN ${sourceSystem}),
    external_id TEXT,
    before_json TEXT CHECK (json_valid(before_json) OR before_json IS NULL),
    after_json TEXT CHECK (json_valid(after_json) OR after_json IS NULL),
    reason TEXT,
    CHECK ((source_system IS NULL) = (external_id IS NULL))
  ) STRICT;

  CREATE INDEX activity_events_by_pov ON activity_events(pov_id, occurred_at, id);

  CREATE TRIGGER activity_events_append_only BEFORE UPDATE ON activity_events
    BEGIN SELECT RAISE(ABORT, 'Activity events are append-only'); END;

  CREATE TRIGGER activity_events_keep_history BEFORE DELETE ON activity_events
    WHEN OLD.pov_id IS NULL OR EXISTS (SELECT 1 FROM povs WHERE id = OLD.pov_id)
    BEGIN SELECT RAISE(ABORT, 'Activity cannot be removed'); END;

  CREATE TABLE risk_rules (
    id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    severity TEXT NOT NULL CHECK (severity IN ('high', 'medium')),
    threshold INTEGER CHECK (threshold >= 0),
    routing_json TEXT NOT NULL CHECK (json_type(routing_json) = 'array')
  ) STRICT;

  CREATE TABLE notifications (
    id TEXT PRIMARY KEY,
    rule_id TEXT NOT NULL REFERENCES risk_rules(id),
    subject_kind TEXT NOT NULL CHECK (subject_kind IN ('pov', 'opportunity', 'reconciliation_issue')),
    subject_id TEXT NOT NULL,
    recipient_kind TEXT NOT NULL CHECK (recipient_kind IN ('person', 'team', 'admin_queue')),
    recipient_id TEXT NOT NULL,
    condition_signature TEXT NOT NULL,
    occurrence INTEGER NOT NULL CHECK (occurrence > 0),
    severity TEXT NOT NULL CHECK (severity IN ('high', 'medium')),
    reason TEXT NOT NULL,
    opened_at TEXT NOT NULL ${timestamp("opened_at")},
    acknowledged_at TEXT ${timestamp("acknowledged_at")},
    acknowledged_by_id TEXT REFERENCES people(id),
    resolved_at TEXT ${timestamp("resolved_at")},
    resolved_by_id TEXT REFERENCES people(id),
    resolution_reason TEXT,
    CHECK ((acknowledged_at IS NULL) = (acknowledged_by_id IS NULL)),
    CHECK (resolved_by_id IS NULL OR resolved_at IS NOT NULL),
    UNIQUE (rule_id, subject_kind, subject_id, recipient_kind, recipient_id, occurrence)
  ) STRICT;

  CREATE UNIQUE INDEX notifications_one_open_per_identity
    ON notifications(rule_id, subject_kind, subject_id, recipient_kind, recipient_id)
    WHERE resolved_at IS NULL;
  CREATE INDEX notifications_by_recipient ON notifications(recipient_kind, recipient_id, resolved_at);

  CREATE TABLE workspace_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    source_mode TEXT NOT NULL CHECK (source_mode IN ('offline', 'hybrid')),
    seed_anchor TEXT ${date("seed_anchor")},
    staged_source_revision INTEGER NOT NULL DEFAULT 0 CHECK (staged_source_revision >= 0)
  ) STRICT;

  INSERT INTO workspace_state(id, source_mode)
    SELECT 1, value FROM app_metadata WHERE key = 'source_mode';

  CREATE TRIGGER workspace_state_keep_mode BEFORE UPDATE OF source_mode ON workspace_state
    WHEN OLD.source_mode <> NEW.source_mode
    BEGIN SELECT RAISE(ABORT, 'Workspace source mode cannot change'); END;
`;
