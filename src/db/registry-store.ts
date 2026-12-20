import type { DatabaseSync } from "node:sqlite";
import type {
  ActivityEvent,
  AcknowledgmentStatus,
  ClosureOutcome,
  Pov,
  PovClosure,
  Product,
  SuccessCriterion,
} from "../contracts/pov.ts";
import type {
  FixtureIntegration,
  PovDetail,
  RegistryRow,
} from "../contracts/registry.ts";
import type { EvalPlatform } from "../contracts/sources.ts";
import { writeTransaction } from "./transactions.ts";

const registryRows = `
  SELECT p.id AS povId, o.id, a.name AS accountName, o.name AS opportunityName,
         p.name, p.type, p.lifecycle, p.scope,
         p.prime_se_id AS primeSeId, p.team_id AS teamId, p.ever_assigned AS everAssigned,
         p.actual_start_on AS actualStartOn, p.assignment_origin AS assignmentOrigin,
         se.name AS primeSeName, t.name AS teamName
  FROM povs p JOIN opportunities o ON p.opportunity_id = o.id
  JOIN accounts a ON o.account_id = a.id
  LEFT JOIN people se ON p.prime_se_id = se.id
  LEFT JOIN teams t ON p.team_id = t.id
`;

type StoredPov = RegistryRow &
  Pick<
    Pov,
    "scope" | "primeSeId" | "teamId" | "actualStartOn" | "assignmentOrigin"
  > & {
    everAssigned: 0 | 1;
  };

type StoredClosure = {
  povId: string;
  outcome: ClosureOutcome;
  completedOn: string;
  rationale: string;
  recordedAt: string;
  recordedById: string;
  accountableSeId: string | null;
  teamId: string;
  actualStartOn: string | null;
  winOn: string | null;
  criteriaResults: string | null;
  acknowledgmentStatus: AcknowledgmentStatus | null;
  acknowledgmentEvidence: string | null;
  supportingNotes: string | null;
  objections: string | null;
  commercialNextSteps: string | null;
  accountableSeName: string | null;
  teamName: string;
};

export function registryStore(database: DatabaseSync) {
  return {
    transact: <Result>(write: () => Result) =>
      writeTransaction(database, write),
    list: () =>
      database
        .prepare(`${registryRows} ORDER BY p.name, p.id`)
        .all() as StoredPov[],
    find: (id: string) =>
      database.prepare(`${registryRows} WHERE p.id = ?`).get(id) as
        | StoredPov
        | undefined,
    contributors: (id: string) =>
      database
        .prepare("SELECT se_id FROM pov_contributors WHERE pov_id = ?")
        .all(id)
        .map(({ se_id }) => se_id as string),
    registrationOpportunities(seId: string) {
      return database
        .prepare(`
        SELECT o.id, a.name AS accountName, o.name AS opportunityName,
               COALESCE(o.team_id, mapped_team.team_id) AS teamId,
               COALESCE(o.prime_se_id, mapped_se.person_id) AS primeSeId,
               CASE WHEN o.prime_se_id IS NOT NULL THEN 'verified'
                    WHEN mapped_se.person_id IS NOT NULL THEN 'synthetic' END AS assignmentOrigin
        FROM opportunities o JOIN accounts a ON o.account_id = a.id
        JOIN people registrant ON registrant.id = ? AND registrant.role = 'se'
        LEFT JOIN synthetic_org_mappings mapped_team ON mapped_team.opportunity_id = o.id AND mapped_team.field = 'team_id'
        LEFT JOIN synthetic_org_mappings mapped_se ON mapped_se.opportunity_id = o.id AND mapped_se.field = 'prime_se_id'
        WHERE COALESCE(o.team_id, mapped_team.team_id) = registrant.team_id
          OR COALESCE(o.prime_se_id, mapped_se.person_id) = registrant.id
        ORDER BY a.name, o.name, o.id
      `)
        .all(seId) as (Pick<
        RegistryRow,
        "id" | "accountName" | "opportunityName"
      > &
        Pick<Pov, "teamId" | "primeSeId" | "assignmentOrigin">)[];
    },
    candidates: (teamId: string) =>
      database
        .prepare(
          "SELECT id, name FROM people WHERE role = 'se' AND team_id = ? ORDER BY name, id",
        )
        .all(teamId) as { id: string; name: string }[],
    teams: () =>
      database
        .prepare("SELECT id, name FROM teams ORDER BY name, id")
        .all() as { id: string; name: string }[],
    products(id?: string): Product[] {
      const rows = id
        ? database
            .prepare(
              "SELECT p.id, p.name, p.vendor, p.enabled FROM products p JOIN pov_products pp ON p.id = pp.product_id WHERE pp.pov_id = ? ORDER BY p.name",
            )
            .all(id)
        : database
            .prepare(
              "SELECT id, name, vendor, enabled FROM products ORDER BY name",
            )
            .all();
      return rows.map(({ id, name, vendor, enabled }) => ({
        id: id as string,
        name: name as string,
        vendor: vendor as Product["vendor"],
        enabled: enabled === 1,
      }));
    },
    criteria(id: string): SuccessCriterion[] {
      const rows = database
        .prepare(`
        SELECT id, pov_id AS povId, text, target, mandatory, result, evidence, position
        FROM success_criteria WHERE pov_id = ? ORDER BY position, id
      `)
        .all(id) as (Omit<SuccessCriterion, "mandatory"> & {
        mandatory: number;
      })[];
      return rows.map((row) => ({ ...row, mandatory: row.mandatory === 1 }));
    },
    environments(id: string): PovDetail["environments"] {
      const requests = database
        .prepare(`
        SELECT r.external_id AS externalId, status, requested_on AS requestedOn,
               applicable_platforms_json AS platforms
        FROM environment_links l JOIN eval_requests r ON l.external_id = r.external_id
        WHERE l.pov_id = ? AND l.source_system = 'eval_instances' ORDER BY r.external_id
      `)
        .all(id) as {
        externalId: string;
        status: string;
        requestedOn: string | null;
        platforms: string;
      }[];
      const members = database.prepare(`
        SELECT external_id AS externalId, request_id AS requestId, platform, status,
               provisioned_on AS provisionedOn, retired_on AS retiredOn
        FROM eval_instances WHERE request_id = ? ORDER BY provisioned_on, external_id
      `);
      return requests.map(({ platforms, ...request }) => ({
        request: {
          ...request,
          applicablePlatforms: JSON.parse(platforms) as EvalPlatform[],
        },
        instances: members.all(
          request.externalId,
        ) as PovDetail["environments"][number]["instances"],
      }));
    },
    closure: (id: string) =>
      database
        .prepare(`
      SELECT c.pov_id AS povId, c.outcome, c.completed_on AS completedOn, c.rationale,
             c.recorded_at AS recordedAt, c.recorded_by_id AS recordedById,
             c.accountable_se_id AS accountableSeId, c.team_id AS teamId,
             c.actual_start_on AS actualStartOn, c.win_on AS winOn,
             c.criteria_results_json AS criteriaResults, c.acknowledgment_status AS acknowledgmentStatus,
             c.acknowledgment_evidence AS acknowledgmentEvidence, c.supporting_notes AS supportingNotes,
             c.objections, c.commercial_next_steps AS commercialNextSteps,
             se.name AS accountableSeName, t.name AS teamName
      FROM pov_closures c LEFT JOIN people se ON c.accountable_se_id = se.id
      JOIN teams t ON c.team_id = t.id WHERE c.pov_id = ?
    `)
        .get(id) as StoredClosure | undefined,
    register(
      pov: Pick<
        Pov,
        | "id"
        | "opportunityId"
        | "name"
        | "type"
        | "teamId"
        | "primeSeId"
        | "assignmentOrigin"
        | "createdAt"
      >,
    ) {
      database
        .prepare(`
        INSERT INTO povs(id, opportunity_id, name, type, team_id, prime_se_id, assignment_origin, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
        .run(
          pov.id,
          pov.opportunityId,
          pov.name,
          pov.type,
          pov.teamId,
          pov.primeSeId,
          pov.assignmentOrigin,
          pov.createdAt,
          pov.createdAt,
        );
      database
        .prepare(
          "INSERT INTO pov_products(pov_id, product_id) VALUES (?, 'moveworks')",
        )
        .run(pov.id);
    },
    assign(id: string, primeSeId: string, at: string) {
      database
        .prepare(
          "UPDATE povs SET prime_se_id = ?, assignment_origin = 'local', updated_at = ? WHERE id = ?",
        )
        .run(primeSeId, at, id);
    },
    close(closure: PovClosure) {
      database
        .prepare(
          "UPDATE povs SET lifecycle = 'closed', meaningful_updated_at = ?, updated_at = ? WHERE id = ?",
        )
        .run(closure.recordedAt, closure.recordedAt, closure.povId);
      const { evidence } = closure;
      database
        .prepare(`
        INSERT INTO pov_closures(pov_id, outcome, completed_on, rationale, recorded_at, recorded_by_id,
          accountable_se_id, team_id, actual_start_on, win_on, criteria_results_json, acknowledgment_status,
          acknowledgment_evidence, supporting_notes, objections, commercial_next_steps)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
        .run(
          closure.povId,
          closure.outcome,
          closure.completedOn,
          closure.rationale,
          closure.recordedAt,
          closure.recordedById,
          closure.accountableSeId,
          closure.teamId,
          closure.actualStartOn,
          closure.winOn,
          evidence ? JSON.stringify(evidence.criteriaResults) : null,
          evidence?.acknowledgmentStatus ?? null,
          evidence?.acknowledgmentEvidence ?? null,
          evidence?.supportingNotes ?? null,
          evidence?.objections ?? null,
          evidence?.commercialNextSteps ?? null,
        );
    },
    event(event: ActivityEvent) {
      database
        .prepare(`
        INSERT INTO activity_events(id, pov_id, actor_id, kind, occurred_at, source_system, external_id, before_json, after_json, reason)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
        .run(
          event.id,
          event.povId,
          event.actorId,
          event.kind,
          event.occurredAt,
          event.sourceKey?.source ?? null,
          event.sourceKey?.externalId ?? null,
          event.before === null ? null : JSON.stringify(event.before),
          event.after === null ? null : JSON.stringify(event.after),
          event.reason,
        );
    },
    integration: () =>
      database
        .prepare(`
      SELECT seed_anchor AS seedAnchor, staged_source_revision AS revision,
             (SELECT COUNT(*) FROM eval_requests) AS requestCount,
             (SELECT COUNT(*) FROM eval_instances) AS instanceCount,
             (SELECT finished_at FROM source_sync_state s JOIN sync_runs r ON r.id = s.last_success_id
              WHERE s.source_system = 'eval_instances') AS lastSuccessfulSyncAt
      FROM workspace_state WHERE id = 1
    `)
        .get() as FixtureIntegration,
  };
}

export type RegistryStore = ReturnType<typeof registryStore>;
