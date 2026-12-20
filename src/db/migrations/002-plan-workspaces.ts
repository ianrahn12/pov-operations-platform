export const migration002 = `
  ALTER TABLE people ADD COLUMN practice TEXT CHECK (practice IN ('AI Foundry', 'Core SE'));
  ALTER TABLE success_criteria ADD COLUMN source_plan_id TEXT;
  ALTER TABLE success_criteria ADD COLUMN source_revision TEXT;
  ALTER TABLE success_criteria ADD COLUMN source_criterion_id TEXT;
  ALTER TABLE success_criteria ADD COLUMN source_position INTEGER CHECK (source_position >= 0);
  CREATE TABLE plan_applications (
    id TEXT PRIMARY KEY,
    pov_id TEXT NOT NULL REFERENCES povs(id) ON DELETE CASCADE,
    external_id TEXT NOT NULL,
    source_system TEXT GENERATED ALWAYS AS ('purple_pages') VIRTUAL,
    revision TEXT,
    scope TEXT,
    criteria_json TEXT NOT NULL CHECK (json_type(criteria_json) = 'array'),
    actor_id TEXT NOT NULL REFERENCES people(id),
    applied_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', applied_at, '+0 seconds') IS applied_at),
    reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
    FOREIGN KEY (source_system, external_id) REFERENCES source_records(source_system, external_id)
  ) STRICT;
  CREATE UNIQUE INDEX plan_application_revision ON plan_applications(pov_id, external_id, json_array(revision));
  UPDATE teams SET name = 'AMS Solutions Engineering' WHERE id = 'fixture-team-dispatch';
  UPDATE teams SET name = 'International Solutions Engineering' WHERE id = 'fixture-team-observatory';
  INSERT INTO people(id, name, role, team_id, practice)
    SELECT 'practice-foundry-ams', 'Quinn Vale', 'se', id, 'AI Foundry' FROM teams WHERE id = 'fixture-team-dispatch';
  INSERT INTO people(id, name, role, team_id, practice)
    SELECT 'practice-foundry-international', 'Rowan Lake', 'se', id, 'AI Foundry' FROM teams WHERE id = 'fixture-team-observatory';
  INSERT INTO people(id, name, role, team_id, practice)
    SELECT 'practice-core-ams', 'Sage Linden', 'se', id, 'Core SE' FROM teams WHERE id = 'fixture-team-dispatch';
  INSERT INTO people(id, name, role, team_id, practice)
    SELECT 'practice-core-international', 'Ellis Cove', 'se', id, 'Core SE' FROM teams WHERE id = 'fixture-team-observatory';
`;
