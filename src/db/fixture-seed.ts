import type { DatabaseSync } from "node:sqlite";
import type { SourceRecord } from "../contracts/sources.ts";
import {
  createFixtureSourceAdapters,
  FIXTURE_KEYS,
  FIXTURE_SEED_ANCHOR,
} from "../sources/fixtures.ts";
import { writeTransaction } from "./transactions.ts";

const personas = [
  {
    id: "fixture-se",
    label: "Riley Finch",
    viewLabel: "Solutions engineer — Moveworks",
    role: "se",
    team: "fixture-team-dispatch",
  },
  {
    id: "fixture-manager",
    label: "Morgan Reed",
    viewLabel: "SE manager — Moveworks",
    role: "manager",
    team: "fixture-team-dispatch",
  },
  {
    id: "fixture-executive",
    label: "Avery Wren",
    viewLabel: "Executive",
    role: "executive",
    team: null,
  },
  {
    id: "fixture-admin",
    label: "Casey Brook",
    viewLabel: "Administrator",
    role: "admin",
    team: null,
  },
] as const;

export function fixturePersonaDirectory(database: DatabaseSync) {
  const summaries = personas.map(({ id, viewLabel: label, role }) => ({
    id,
    label,
    role,
  }));
  return {
    list: () => summaries,
    find(id: string) {
      const summary = summaries.find((candidate) => candidate.id === id);
      const person =
        summary &&
        database.prepare("SELECT role FROM people WHERE id = ?").get(id);
      if (!summary || person?.role !== summary.role) return undefined;
      const managedTeamIds = database
        .prepare(
          "SELECT team_id FROM team_managers WHERE manager_id = ? ORDER BY team_id",
        )
        .all(id)
        .map(({ team_id }) => team_id as string);
      return { summary, actor: { id, role: summary.role, managedTeamIds } };
    },
  };
}

export function insertSourceRecord(
  database: DatabaseSync,
  record: SourceRecord,
  at: string,
) {
  const { key, kind, provenance, revision, ...facts } = record;
  return database
    .prepare(`
    INSERT INTO source_records(source_system, external_id, kind, provenance, revision, facts_json, accepted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(source_system, external_id) DO NOTHING
  `)
    .run(
      key.source,
      key.externalId,
      kind,
      provenance,
      revision ?? null,
      JSON.stringify(facts),
      at,
    ).changes;
}

export async function readOfflineFixtureBaseline() {
  const adapters = createFixtureSourceAdapters();
  const [{ records }, { records: plans }] = await Promise.all([
    adapters.crm.pull(),
    adapters.pages.pull(),
  ]);
  const plan = plans.find(
    ({ key }) => key.externalId === FIXTURE_KEYS.plans.planned,
  );
  if (!plan) throw new Error("The baseline Lantern plan is missing.");
  return { records, plan };
}

export function seedSourcePersonas(database: DatabaseSync) {
  database.exec(`
      INSERT INTO org_scopes(id, geo, country, us_major_area)
        VALUES ('fixture-scope-dispatch', 'AMS', 'US', 'Commercial'),
               ('fixture-scope-observatory', 'EMEA', 'GB', NULL);
      INSERT INTO teams(id, name, org_scope_id)
        VALUES ('fixture-team-dispatch', 'Moveworks', NULL),
               ('fixture-team-observatory', 'Core', NULL);
      INSERT OR IGNORE INTO teams(id, name) VALUES ('team-ai-foundry', 'AI Foundry');
    `);
  const addPerson = database.prepare(
    "INSERT INTO people(id, name, role, team_id) VALUES (?, ?, ?, ?)",
  );
  for (const persona of personas)
    addPerson.run(persona.id, persona.label, persona.role, persona.team);
  addPerson.run(
    "fixture-se-observatory",
    "Devon Star",
    "se",
    database.prepare("SELECT source_mode FROM workspace_state WHERE id=1").get()
      ?.source_mode === "hybrid"
      ? "fixture-team-dispatch"
      : "fixture-team-observatory",
  );
  const addPractice = database.prepare(
    "INSERT INTO people(id, name, role, team_id, practice) VALUES (?, ?, 'se', ?, ?)",
  );
  addPractice.run(
    "practice-foundry-ams",
    "Quinn Vale",
    "team-ai-foundry",
    null,
  );
  addPractice.run(
    "practice-foundry-international",
    "Rowan Lake",
    "team-ai-foundry",
    null,
  );
  addPractice.run(
    "practice-core-ams",
    "Sage Linden",
    "fixture-team-observatory",
    null,
  );
  addPractice.run(
    "practice-core-international",
    "Ellis Cove",
    "fixture-team-observatory",
    null,
  );
  database
    .prepare("INSERT INTO team_managers(team_id, manager_id) VALUES (?, ?)")
    .run("fixture-team-dispatch", "fixture-manager");
}

export function seedOfflineFixtureBaseline(
  database: DatabaseSync,
  { records, plan }: Awaited<ReturnType<typeof readOfflineFixtureBaseline>>,
) {
  seedSourcePersonas(database);
  const at = `${FIXTURE_SEED_ANCHOR}T00:00:00.000Z`;
  const addAccount = database.prepare(
    "INSERT INTO accounts(id, name, ae, geo, country, us_major_area) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const addOpportunity = database.prepare(`
      INSERT INTO opportunities (id, account_id, name, ae, stage, value_cents, notes_json, outcome, closed_won_cents, closed_on, forecast_close_on)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
  for (const record of records.filter((record) => record.kind === "account")) {
    addAccount.run(
      record.key.externalId,
      record.name,
      record.ae ?? null,
      record.geo ?? null,
      record.country ?? null,
      record.usMajorArea ?? null,
    );
    insertSourceRecord(database, record, at);
  }
  for (const record of records.filter(
    (record) => record.kind === "opportunity",
  )) {
    addOpportunity.run(
      record.key.externalId,
      record.accountId,
      record.name,
      record.ae ?? null,
      record.stage ?? null,
      record.valueCents ?? null,
      record.notes ? JSON.stringify(record.notes) : null,
      record.outcome ?? null,
      record.closedWonCents ?? null,
      record.closedOn ?? null,
      record.forecastCloseOn ?? null,
    );
    insertSourceRecord(database, record, at);
  }
  const mapTeam = database.prepare(`
      INSERT INTO synthetic_org_mappings (id, opportunity_id, field, team_id, provenance)
      VALUES (?, ?, 'team_id', ?, 'Fictional offline staffing')
    `);
  mapTeam.run(
    "fixture-map-dispatch",
    FIXTURE_KEYS.opportunities.planned,
    "fixture-team-dispatch",
  );
  mapTeam.run(
    "fixture-map-observatory",
    FIXTURE_KEYS.opportunities.won,
    "fixture-team-observatory",
  );
  database
    .prepare(`
      INSERT INTO synthetic_org_mappings(id, opportunity_id, field, person_id, provenance)
      VALUES ('fixture-map-lantern-se', ?, 'prime_se_id', 'fixture-se', 'Fictional offline staffing')
    `)
    .run(FIXTURE_KEYS.opportunities.planned);
  database
    .prepare(`
      INSERT INTO povs(id, opportunity_id, name, type, team_id, planned_start_on, scope, created_at, updated_at)
      VALUES (?, ?, 'Lantern Dispatch evaluation', 'traditional', 'fixture-team-dispatch', ?, ?, ?, ?)
    `)
    .run(
      FIXTURE_KEYS.plannedPov,
      FIXTURE_KEYS.opportunities.planned,
      FIXTURE_SEED_ANCHOR,
      plan.scope ?? null,
      at,
      at,
    );
  database
    .prepare(
      "INSERT INTO pov_products(pov_id, product_id) VALUES (?, 'moveworks')",
    )
    .run(FIXTURE_KEYS.plannedPov);
  const addCriterion = database.prepare(
    "INSERT INTO success_criteria(id, pov_id, text, target, mandatory, position) VALUES (?, ?, ?, ?, ?, ?)",
  );
  for (const [position, criterion] of (plan.criteria ?? []).entries()) {
    addCriterion.run(
      `${FIXTURE_KEYS.plannedPov}-criterion-${position}`,
      FIXTURE_KEYS.plannedPov,
      criterion.text,
      criterion.target ?? null,
      Number(criterion.mandatory ?? false),
      position,
    );
  }
  insertSourceRecord(database, plan, at);
  database
    .prepare(
      "INSERT INTO plan_links(external_id, opportunity_id, pov_id, linked_at) VALUES (?, ?, ?, ?)",
    )
    .run(
      plan.key.externalId,
      FIXTURE_KEYS.opportunities.planned,
      FIXTURE_KEYS.plannedPov,
      at,
    );
  database
    .prepare("UPDATE workspace_state SET seed_anchor = ? WHERE id = 1")
    .run(FIXTURE_SEED_ANCHOR);
}

export async function initializeOfflineFixtures(database: DatabaseSync) {
  const readState = () =>
    database
      .prepare(
        "SELECT source_mode, seed_anchor FROM workspace_state WHERE id = 1",
      )
      .get();
  const state = readState();
  if (state?.source_mode !== "offline" || state.seed_anchor !== null) return;
  const baseline = await readOfflineFixtureBaseline();
  writeTransaction(database, () => {
    if (readState()?.seed_anchor === null)
      seedOfflineFixtureBaseline(database, baseline);
  });
}
