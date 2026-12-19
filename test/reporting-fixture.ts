import type { DatabaseSync } from "node:sqlite";
import { initializeOfflineFixtures } from "../src/db/fixture-seed.ts";
import { writeTransaction } from "../src/db/transactions.ts";

export const dispatch = "fixture-team-dispatch";
export const observatory = "fixture-team-observatory";
export const riley = "fixture-se";
export const devon = "fixture-se-observatory";
export const collaborator = "fixture-se-collab";
export const observatoryManager = "report-manager-observatory";

export async function seedReportingFixture(database: DatabaseSync) {
  await initializeOfflineFixtures(database);
  writeTransaction(database, () => {
    const at = "2026-06-15T12:00:00.000Z";
    database.exec(`
      INSERT INTO people(id, name, role, team_id) VALUES
        ('fixture-se-collab', 'Taylor Vale', 'se', 'fixture-team-observatory'),
        ('report-manager-observatory', 'Sam Hale', 'manager', 'fixture-team-observatory');
      INSERT INTO team_managers(team_id, manager_id) VALUES
        ('fixture-team-observatory', 'report-manager-observatory');
      INSERT INTO products(id, name, vendor) VALUES ('opaque-product-b', 'opaque-product-b', 'servicenow');
      INSERT INTO accounts(id, name, geo, country, us_major_area) VALUES
        ('report-account', 'Fictional Report Account', 'AMS', 'US', 'Commercial'),
        ('report-emea', 'Fictional EMEA Account', 'EMEA', 'GB', NULL),
        ('report-apac', 'Fictional APAC Account', NULL, NULL, NULL);
      INSERT INTO synthetic_org_mappings(id, account_id, field, dimension_value, provenance) VALUES
        ('report-apac-geo', 'report-apac', 'geo', 'APAC', 'Fictional lab'),
        ('report-apac-country', 'report-apac', 'country', 'AU', 'Fictional lab');
      INSERT INTO opportunities(id, account_id, name, value_cents, outcome, closed_won_cents, closed_on) VALUES
        ('report-opp-won', 'report-account', 'Fictional Won', 10000000, 'won', 7000000, '2026-05-20'),
        ('report-opp-lost', 'report-account', 'Fictional Lost', 10000000, 'lost', NULL, '2026-05-01'),
        ('report-opp-pending', 'report-account', 'Fictional Pending', 10000000, 'pending', NULL, NULL),
        ('report-opp-unknown', 'report-apac', 'Fictional Unknown', NULL, NULL, NULL, NULL),
        ('report-opp-active-a', 'report-account', 'Fictional Active A', 10000000, 'pending', NULL, NULL),
        ('report-opp-active-b', 'report-emea', 'Fictional Active B', 10000000, 'pending', NULL, NULL),
        ('report-opp-hold', 'report-emea', 'Fictional On Hold', 36500000, 'pending', NULL, NULL);
    `);
    const pov = database.prepare(`
      INSERT INTO povs(id, opportunity_id, name, type, lifecycle, prime_se_id, team_id, actual_start_on, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const product = database.prepare(
      "INSERT INTO pov_products(pov_id, product_id) VALUES (?, ?)",
    );
    const close = database.prepare(`
      INSERT INTO pov_closures(pov_id, outcome, completed_on, rationale, recorded_at, recorded_by_id, accountable_se_id,
        team_id, actual_start_on, win_on, criteria_results_json, acknowledgment_status)
      VALUES (?, ?, ?, 'Independent fictional oracle', ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    function closed(
      id: string,
      opportunity: string,
      outcome: string,
      completedOn: string,
      teamId: string,
      accountableSeId: string | null,
      startOn: string | null,
      overlap = false,
    ) {
      pov.run(
        id,
        opportunity,
        id,
        "traditional",
        "closed",
        accountableSeId,
        teamId,
        startOn,
        at,
        at,
      );
      product.run(id, "moveworks");
      if (overlap) product.run(id, "opaque-product-b");
      const win = outcome === "technical_win";
      close.run(
        id,
        outcome,
        completedOn,
        at,
        accountableSeId ?? "fixture-manager",
        accountableSeId,
        teamId,
        startOn,
        win ? completedOn : null,
        win ? "[]" : null,
        win ? "pending" : null,
      );
    }
    closed(
      "report-hidden-may-win",
      "report-opp-won",
      "technical_win",
      "2026-05-02",
      dispatch,
      riley,
      "2026-05-01",
    );
    closed(
      "report-visible-june-repeat",
      "report-opp-won",
      "technical_win",
      "2026-06-05",
      observatory,
      devon,
      "2026-05-30",
      true,
    );
    closed(
      "report-win-crm-lost",
      "report-opp-lost",
      "technical_win",
      "2026-05-05",
      observatory,
      devon,
      "2026-05-02",
      true,
    );
    closed(
      "report-win-crm-pending",
      "report-opp-pending",
      "technical_win",
      "2026-05-10",
      observatory,
      devon,
      null,
      true,
    );
    closed(
      "report-technical-loss",
      "report-opp-lost",
      "technical_loss",
      "2026-05-31",
      observatory,
      devon,
      "2026-05-31",
    );
    closed(
      "report-inconclusive",
      "report-opp-pending",
      "inconclusive",
      "2026-05-01",
      observatory,
      devon,
      "2026-05-08",
    );
    closed(
      "test-registry-never-assigned",
      "report-opp-pending",
      "cancelled",
      "2026-05-13",
      dispatch,
      null,
      null,
    );
    closed(
      "report-win-crm-unknown",
      "report-opp-unknown",
      "technical_win",
      "2026-07-12",
      observatory,
      devon,
      null,
    );
    for (const [id, opportunity, type, lifecycle, seId, teamId] of [
      [
        "report-active-a1",
        "report-opp-active-a",
        "traditional",
        "active",
        riley,
        dispatch,
      ],
      [
        "report-active-a2",
        "report-opp-active-a",
        "traditional",
        "active",
        riley,
        dispatch,
      ],
      [
        "report-active-b",
        "report-opp-active-b",
        "labs",
        "active",
        devon,
        observatory,
      ],
      [
        "report-on-hold",
        "report-opp-hold",
        "labs",
        "on_hold",
        null,
        observatory,
      ],
    ] as const) {
      pov.run(id, opportunity, id, type, lifecycle, seId, teamId, null, at, at);
      product.run(id, "moveworks");
    }
    product.run("fixture-pov-lantern", "opaque-product-b");
    database.exec(`
      UPDATE povs SET prime_se_id = 'fixture-se', team_id = 'fixture-team-dispatch'
      WHERE id = 'fixture-pov-lantern';
      INSERT INTO pov_contributors(pov_id, se_id, kind, assigned_at)
      VALUES ('fixture-pov-lantern', 'fixture-se-collab', 'collaborator', '${at}');
      INSERT INTO pov_effort(id, pov_id, se_id, work_date, minutes, contributor_team_id, created_at, updated_at)
      VALUES ('report-effort-riley', 'fixture-pov-lantern', 'fixture-se', '2026-06-12', 60, 'fixture-team-dispatch', '${at}', '${at}'),
             ('report-effort-collab', 'fixture-pov-lantern', 'fixture-se-collab', '2026-06-12', 90, 'fixture-team-observatory', '${at}', '${at}');
    `);
  });
}
