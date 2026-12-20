import type { DatabaseSync } from "node:sqlite";
import type { ReportingStore } from "../application/reporting.ts";
import type { Geo } from "../contracts/pov.ts";
import { povDisplayNameSql, teamDisplayNameSql } from "./display-labels.ts";
import type {
  ReportingClosure,
  ReportingEffort,
  ReportingOpportunity,
  ReportingPov,
} from "../domain/reporting-cohorts.ts";

export function reportingStore(database: DatabaseSync): ReportingStore {
  const povs = database.prepare(`
    SELECT p.id, p.opportunity_id AS opportunityId, ${povDisplayNameSql()} AS name, p.type, p.lifecycle,
           p.prime_se_id AS primeSeId, p.team_id AS teamId, p.ever_assigned AS everAssigned,
           (SELECT COUNT(*) FROM environment_links l
            JOIN eval_instances i ON i.request_id = l.external_id
            WHERE l.source_system = 'eval_instances' AND l.pov_id = p.id)
           + (SELECT COUNT(*) FROM environment_links l
              WHERE l.source_system = 'labs' AND l.pov_id = p.id) AS environmentCount
    FROM povs p ORDER BY p.id
  `);
  const opportunities = database.prepare(`
    SELECT o.id, o.name, a.name AS accountName, o.value_cents AS valueCents, o.outcome,
           o.closed_won_cents AS closedWonCents, o.closed_on AS closedOn,
           COALESCE(a.geo, g.dimension_value) AS geo,
           COALESCE(a.country, c.dimension_value) AS country,
           COALESCE(a.us_major_area, u.dimension_value) AS usMajorArea
    FROM opportunities o JOIN accounts a ON a.id = o.account_id
    LEFT JOIN synthetic_org_mappings g ON g.account_id = a.id AND g.field = 'geo'
    LEFT JOIN synthetic_org_mappings c ON c.account_id = a.id AND c.field = 'country'
    LEFT JOIN synthetic_org_mappings u ON u.account_id = a.id AND u.field = 'us_major_area'
    ORDER BY o.id
  `);
  const closures = database.prepare(`
    SELECT pov_id AS povId, outcome, team_id AS teamId, accountable_se_id AS accountableSeId,
           completed_on AS completedOn, actual_start_on AS actualStartOn, win_on AS winOn
    FROM pov_closures ORDER BY pov_id
  `);
  const effort = database.prepare(`
    SELECT id, pov_id AS povId, se_id AS seId, contributor_team_id AS contributorTeamId,
           work_date AS workDate, minutes FROM pov_effort ORDER BY work_date, id
  `);
  const members = database.prepare(
    "SELECT pov_id AS id, se_id AS member FROM pov_contributors ORDER BY pov_id, se_id",
  );
  const productLinks = database.prepare(
    "SELECT pov_id AS id, product_id AS member FROM pov_products ORDER BY pov_id, product_id",
  );
  const managers = database.prepare(
    "SELECT team_id AS id, manager_id AS member FROM team_managers ORDER BY team_id, manager_id",
  );
  const people = database.prepare("SELECT id, name FROM people");
  const teams = database.prepare(
    `SELECT t.id, ${teamDisplayNameSql} AS name FROM teams t`,
  );
  const products = database.prepare("SELECT id, name FROM products");

  function names(statement: typeof people) {
    return new Map(
      statement.all().map((row) => [row.id as string, row.name as string]),
    );
  }
  function byOwner(statement: typeof members) {
    const rows = statement.all() as { id: string; member: string }[];
    const result = new Map<string, string[]>();
    for (const { id, member } of rows) {
      const group = result.get(id);
      if (group) group.push(member);
      else result.set(id, [member]);
    }
    return result;
  }

  return {
    read() {
      const byPov = byOwner(members);
      const byProduct = byOwner(productLinks);
      const storedPovs = povs.all() as (Omit<
        ReportingPov,
        "everAssigned" | "productIds" | "contributorIds"
      > & { everAssigned: number })[];
      const storedOpportunities = opportunities.all() as (Omit<
        ReportingOpportunity,
        "dimensions"
      > & {
        geo: Geo | null;
        country: string | null;
        usMajorArea: string | null;
      })[];
      return {
        povs: storedPovs.map(({ everAssigned, ...row }) => ({
          ...row,
          everAssigned: everAssigned === 1,
          contributorIds: byPov.get(row.id) ?? [],
          productIds: byProduct.get(row.id) ?? [],
        })),
        opportunities: storedOpportunities.map(
          ({ geo, country, usMajorArea, ...row }) => ({
            ...row,
            dimensions: { geo, country, usMajorArea },
          }),
        ),
        closures: closures.all() as ReportingClosure[],
        effort: effort.all() as ReportingEffort[],
        managersByTeam: byOwner(managers),
        people: names(people),
        teams: names(teams),
        products: names(products),
      };
    },
  };
}
