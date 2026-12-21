import type { DatabaseSync } from "node:sqlite";
import type {
  ActivityEvent,
  AcknowledgmentStatus,
  ClosureOutcome,
  LabsGrantRecord,
  Notification,
  Pov,
  PovClosure,
  PovEffort,
  Product,
  RiskRule,
  SuccessCriterion,
} from "../contracts/pov.ts";
import type {
  FixtureIntegration,
  ExecutionInput,
  PovDetail,
  RegistryEffort,
  RegistryRow,
  ContributorCandidate,
  StaffingCandidate,
} from "../contracts/registry.ts";
import type { EvalPlatform } from "../contracts/sources.ts";
import {
  defaultRiskRules,
  type PovHealthInput,
} from "../domain/registry-health.ts";
import { writeTransaction } from "./transactions.ts";
import { povDisplayNameSql, teamDisplayNameSql } from "./display-labels.ts";
import {
  classifyReconciliation,
  readPovSourceRequirements,
} from "./source-requirements.ts";

const registryRows = `
  SELECT p.id AS povId, o.id, a.name AS accountName, o.name AS opportunityName,
         ${povDisplayNameSql()} AS name, p.type, p.lifecycle, p.scope,
         p.prime_se_id AS primeSeId, p.team_id AS teamId, p.ever_assigned AS everAssigned,
         p.actual_start_on AS actualStartOn, p.assignment_origin AS assignmentOrigin,
         p.planned_start_on AS plannedStartOn, p.target_completion_on AS targetCompletionOn,
         p.next_steps AS nextSteps, p.risks, p.meaningful_updated_at AS meaningfulUpdatedAt,
         p.manual_risk_reason AS manualRiskReason, p.manual_risk_at AS manualRiskAt, p.created_at AS createdAt,
         o.stage, o.value_cents AS valueCents, o.outcome, o.closed_on AS closedOn,
         o.forecast_close_on AS forecastCloseOn, COALESCE(o.ae, a.ae) AS ae,
         se.name AS primeSeName, ${teamDisplayNameSql} AS teamName
  FROM povs p JOIN opportunities o ON p.opportunity_id = o.id
  JOIN accounts a ON o.account_id = a.id
  LEFT JOIN people se ON p.prime_se_id = se.id
  LEFT JOIN teams t ON p.team_id = t.id
`;

type StoredPov = Omit<
  RegistryRow,
  "health" | "reconciliation" | "productNames"
> &
  Pick<
    Pov,
    | "scope"
    | "primeSeId"
    | "teamId"
    | "actualStartOn"
    | "assignmentOrigin"
    | "plannedStartOn"
    | "nextSteps"
    | "risks"
    | "meaningfulUpdatedAt"
    | "createdAt"
  > & {
    everAssigned: 0 | 1;
    manualRiskReason: string | null;
    manualRiskAt: string | null;
  } & NonNullable<PovDetail["commercial"]>;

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
  const notificationFields = `
    SELECT id, rule_id AS ruleId, subject_kind AS subjectKind, subject_id AS subjectId,
      recipient_kind AS recipientKind, recipient_id AS recipientId, condition_signature AS conditionSignature,
      occurrence, severity, reason, opened_at AS openedAt, acknowledged_at AS acknowledgedAt,
      acknowledged_by_id AS acknowledgedById, resolved_at AS resolvedAt, resolved_by_id AS resolvedById,
      resolution_reason AS resolutionReason FROM notifications
  `;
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
    contributorDetails: (id: string) =>
      database
        .prepare(`
        SELECT c.pov_id AS povId, c.se_id AS seId, c.kind, c.assigned_at AS assignedAt, p.name,
          p.practice, p.team_id AS teamId, ${teamDisplayNameSql} AS teamName
        FROM pov_contributors c JOIN people p ON p.id = c.se_id
        LEFT JOIN teams t ON t.id = p.team_id
        WHERE c.pov_id = ? ORDER BY c.kind, p.name, p.id
      `)
        .all(id) as PovDetail["contributors"],
    people: () =>
      database
        .prepare(
          `SELECT p.id, p.name, p.practice, p.team_id AS teamId, ${teamDisplayNameSql} AS teamName FROM people p LEFT JOIN teams t ON t.id = p.team_id WHERE p.role = 'se' ORDER BY p.name, p.id`,
        )
        .all() as ContributorCandidate[],
    managerIds: (id: string) =>
      database
        .prepare(
          "SELECT manager_id AS id FROM team_managers WHERE team_id = ? ORDER BY manager_id",
        )
        .all(id)
        .map(({ id }) => id as string),
    writeContributor(
      id: string,
      seId: string,
      kind: PovDetail["contributors"][number]["kind"] | null,
      at: string,
    ) {
      if (kind === null) {
        database
          .prepare(
            "DELETE FROM pov_contributors WHERE pov_id = ? AND se_id = ?",
          )
          .run(id, seId);
      } else {
        database
          .prepare(`
          INSERT INTO pov_contributors(pov_id, se_id, kind, assigned_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(pov_id, se_id) DO UPDATE SET kind = excluded.kind, assigned_at = excluded.assigned_at
        `)
          .run(id, seId, kind, at);
      }
    },
    effort(id?: string) {
      return database
        .prepare(`
        SELECT e.id, e.pov_id AS povId, e.se_id AS seId, e.work_date AS workDate, e.minutes,
          e.contributor_team_id AS contributorTeamId, e.created_at AS createdAt, e.updated_at AS updatedAt,
          p.name AS seName, ${teamDisplayNameSql} AS teamName, ${povDisplayNameSql("v")} AS povName
        FROM pov_effort e JOIN people p ON p.id = e.se_id JOIN povs v ON v.id = e.pov_id
        LEFT JOIN teams t ON t.id = e.contributor_team_id
        ${id === undefined ? "" : "WHERE e.pov_id = ?"} ORDER BY e.work_date DESC, e.id
      `)
        .all(...(id === undefined ? [] : [id])) as (RegistryEffort & {
        povName: string;
      })[];
    },
    writeEffort(entry: PovEffort) {
      database
        .prepare(`
        INSERT INTO pov_effort(id, pov_id, se_id, work_date, minutes, contributor_team_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(pov_id, se_id, work_date) DO UPDATE SET minutes = excluded.minutes, updated_at = excluded.updated_at
      `)
        .run(
          entry.id,
          entry.povId,
          entry.seId,
          entry.workDate,
          entry.minutes,
          entry.contributorTeamId,
          entry.createdAt,
          entry.updatedAt,
        );
    },
    writeExecution(
      id: string,
      input: ExecutionInput,
      at: string,
      nextId: () => string,
    ) {
      const previousCriteria = this.criteria(id);
      database
        .prepare(`
        UPDATE povs SET name = ?, lifecycle = ?, planned_start_on = ?, actual_start_on = ?,
          target_completion_on = ?, scope = ?, next_steps = ?, risks = ?, meaningful_updated_at = ?, updated_at = ?
        WHERE id = ?
      `)
        .run(
          input.name,
          input.lifecycle,
          input.plannedStartOn,
          input.actualStartOn,
          input.targetCompletionOn,
          input.scope,
          input.nextSteps,
          input.risks,
          at,
          at,
          id,
        );
      database.prepare("DELETE FROM success_criteria WHERE pov_id = ?").run(id);
      const add = database.prepare(`
        INSERT INTO success_criteria(id, pov_id, text, target, mandatory, result, evidence, position,
          source_plan_id, source_revision, source_criterion_id, source_position)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const unmatched = [...previousCriteria];
      for (const [position, criterion] of input.criteria.entries()) {
        const matches = unmatched.filter(
          (prior) =>
            prior.text === criterion.text &&
            prior.target === criterion.target &&
            prior.mandatory === criterion.mandatory,
        );
        // Duplicate definitions have no stable caller identity; do not guess provenance.
        const prior = matches.length === 1 ? matches[0] : undefined;
        if (prior) unmatched.splice(unmatched.indexOf(prior), 1);
        const source =
          prior?.text === criterion.text &&
          prior.target === criterion.target &&
          prior.mandatory === criterion.mandatory
            ? prior.source
            : null;
        add.run(
          nextId(),
          id,
          criterion.text,
          criterion.target,
          Number(criterion.mandatory),
          criterion.result,
          criterion.evidence,
          position,
          source?.planId ?? null,
          source?.revision ?? null,
          source?.criterionId ?? null,
          source?.position ?? null,
        );
      }
      database
        .prepare(
          "DELETE FROM pov_products WHERE pov_id = ? AND product_id <> 'moveworks'",
        )
        .run(id);
      const join = database.prepare(
        "INSERT INTO pov_products(pov_id, product_id) VALUES (?, ?)",
      );
      for (const productId of input.productIds)
        if (productId !== "moveworks") join.run(id, productId);
    },
    manualRisk(id: string, reason: string | null, actor: string, at: string) {
      database
        .prepare(`
        UPDATE povs SET manual_risk_reason = ?, manual_risk_by_id = ?, manual_risk_at = ?,
          meaningful_updated_at = ?, updated_at = ? WHERE id = ?
      `)
        .run(
          reason,
          reason === null ? null : actor,
          reason === null ? null : at,
          at,
          at,
          id,
        );
    },
    activity(id: string): PovDetail["activity"] {
      const rows = database
        .prepare(`
        SELECT e.id, e.pov_id AS povId, actor_id AS actorId, p.name AS actorName, e.kind, occurred_at AS occurredAt,
         source_system AS source, external_id AS externalId, before_json AS beforeJson, after_json AS afterJson, e.reason
        FROM activity_events e LEFT JOIN people p ON p.id = e.actor_id
        WHERE e.pov_id = ? ORDER BY occurred_at DESC, e.rowid DESC
      `)
        .all(id) as (Omit<
        PovDetail["activity"][number],
        "sourceKey" | "before" | "after"
      > & {
        source: NonNullable<ActivityEvent["sourceKey"]>["source"] | null;
        externalId: string | null;
        beforeJson: string | null;
        afterJson: string | null;
      })[];
      return rows.map(
        ({ source, externalId, beforeJson, afterJson, ...row }) => ({
          ...row,
          sourceKey: source && externalId ? { source, externalId } : null,
          before: beforeJson === null ? null : JSON.parse(beforeJson),
          after: afterJson === null ? null : JSON.parse(afterJson),
        }),
      );
    },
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
          "SELECT id, name, practice FROM people WHERE role = 'se' AND team_id = ? ORDER BY name, id",
        )
        .all(teamId) as StaffingCandidate[],
    teams: () =>
      database
        .prepare(
          `SELECT t.id, ${teamDisplayNameSql} AS name FROM teams t ORDER BY name, t.id`,
        )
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
        SELECT id, pov_id AS povId, text, target, mandatory, result, evidence, position,
          source_plan_id AS sourcePlanId, source_revision AS sourceRevision,
          source_criterion_id AS sourceCriterionId, source_position AS sourcePosition
        FROM success_criteria WHERE pov_id = ? ORDER BY position, id
      `)
        .all(id) as (Omit<SuccessCriterion, "mandatory"> & {
        mandatory: number;
        sourcePlanId: string | null;
        sourceRevision: string | null;
        sourceCriterionId: string | null;
        sourcePosition: number | null;
      })[];
      return rows.map(
        ({
          sourcePlanId,
          sourceRevision,
          sourceCriterionId,
          sourcePosition,
          ...row
        }) => ({
          ...row,
          mandatory: row.mandatory === 1,
          source:
            sourcePlanId === null
              ? null
              : {
                  planId: sourcePlanId,
                  revision: sourceRevision,
                  criterionId: sourceCriterionId,
                  position: sourcePosition ?? row.position,
                },
        }),
      );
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
    labs: (id: string) =>
      database
        .prepare(`
      SELECT g.external_id AS externalId, g.sandbox_reference AS sandboxReference, g.status,
        g.granted_on AS grantedOn, g.ends_on AS endsOn FROM labs_grants g
      JOIN environment_links l ON l.source_system = 'labs' AND l.external_id = g.external_id
      WHERE l.pov_id = ? ORDER BY g.external_id
    `)
        .all(id) as LabsGrantRecord[],
    sourceStatus(id: string) {
      const requirements = readPovSourceRequirements(database, id);
      if (!requirements) return undefined;
      const issues = database
        .prepare(`
        SELECT issue_key AS issueKey, kind FROM reconciliation_issues WHERE status = 'open' AND pov_id = ? ORDER BY issue_key
      `)
        .all(id) as { issueKey: string; kind: string }[];
      return {
        status: classifyReconciliation(requirements.complete, issues),
        missing: requirements.missing,
        issueKeys: issues.map(({ issueKey }) => issueKey),
      };
    },
    healthInputs(id: string):
      | (PovHealthInput & {
          reconciliation: RegistryRow["reconciliation"];
          registryComplete: boolean;
        })
      | undefined {
      const pov = this.find(id);
      if (!pov) return undefined;
      const source = this.sourceStatus(id);
      const missing = source?.missing ?? [];
      const issueKeys = source?.issueKeys ?? [];
      const sourceGap = missing.length
        ? `Review missing source records: ${missing.join(", ")}.`
        : issueKeys.length
          ? "Review the unresolved source discrepancies."
          : null;
      return {
        ...pov,
        reconciliation: source?.status ?? null,
        registryComplete:
          pov.lifecycle === "closed" ||
          (pov.teamId !== null &&
            (pov.lifecycle === "planned" ||
              (pov.actualStartOn !== null && pov.primeSeId !== null))),
        sourceGap,
        sourceSignature: JSON.stringify([missing, issueKeys]),
        hasCriteria: this.criteria(id).some(
          ({ text }) => text.trim().length > 0,
        ),
      };
    },
    riskRules(): RiskRule[] {
      const stored = database
        .prepare(
          "SELECT id, enabled, severity, threshold, routing_json AS routing FROM risk_rules",
        )
        .all() as (Omit<RiskRule, "enabled" | "routing"> & {
        enabled: number;
        routing: string;
      })[];
      return defaultRiskRules.map((preset) => {
        const row = stored.find(({ id }) => id === preset.id);
        return row
          ? {
              ...row,
              enabled: Boolean(row.enabled),
              routing: JSON.parse(row.routing),
            }
          : preset;
      });
    },
    saveRule(rule: RiskRule, preserve: boolean) {
      database
        .prepare(`
        INSERT INTO risk_rules(id, enabled, severity, threshold, routing_json) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO ${preserve ? "NOTHING" : "UPDATE SET enabled = excluded.enabled, severity = excluded.severity, threshold = excluded.threshold, routing_json = excluded.routing_json"}
      `)
        .run(
          rule.id,
          Number(rule.enabled),
          rule.severity,
          rule.threshold,
          JSON.stringify(rule.routing),
        );
    },
    notifications: () =>
      database
        .prepare(`${notificationFields} ORDER BY opened_at DESC, rowid DESC`)
        .all() as Notification[],
    notificationOwner(kind: Notification["recipientKind"], id: string) {
      if (kind === "admin_queue") return "Administration queue";
      const row =
        kind === "person"
          ? database.prepare("SELECT name FROM people WHERE id = ?").get(id)
          : database
              .prepare(
                `SELECT ${teamDisplayNameSql} AS name FROM teams t WHERE t.id = ?`,
              )
              .get(id);
      return row ? String(row.name) : "Management queue";
    },
    clearManualNotificationSuppression(id: string) {
      // Preserve the resolved audit row while ending suppression for this occurrence.
      database
        .prepare(`
        UPDATE notifications SET condition_signature = 'cleared:' || condition_signature
        WHERE id = ? AND resolved_by_id IS NOT NULL AND condition_signature NOT LIKE 'cleared:%'
      `)
        .run(id);
    },
    openNotification(
      n: Omit<
        Notification,
        | "acknowledgedAt"
        | "acknowledgedById"
        | "resolvedAt"
        | "resolvedById"
        | "resolutionReason"
      >,
    ) {
      database
        .prepare(`
        INSERT INTO notifications(id, rule_id, subject_kind, subject_id, recipient_kind, recipient_id,
          condition_signature, occurrence, severity, reason, opened_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
        .run(
          n.id,
          n.ruleId,
          n.subjectKind,
          n.subjectId,
          n.recipientKind,
          n.recipientId,
          n.conditionSignature,
          n.occurrence,
          n.severity,
          n.reason,
          n.openedAt,
        );
    },
    acknowledgeNotification(id: string, at: string, actorId: string) {
      database
        .prepare(`
        UPDATE notifications SET acknowledged_at = ?, acknowledged_by_id = ?
        WHERE id = ? AND acknowledged_at IS NULL AND resolved_at IS NULL
      `)
        .run(at, actorId, id);
    },
    resolveNotification(
      id: string,
      at: string,
      actorId: string | null,
      reason: string,
    ) {
      database
        .prepare(`
        UPDATE notifications SET resolved_at = ?, resolved_by_id = ?, resolution_reason = ?
        WHERE id = ? AND resolved_at IS NULL
      `)
        .run(at, actorId, reason, id);
    },
    unmatchedIssues() {
      return database
        .prepare(`
        SELECT id FROM reconciliation_issues WHERE status = 'open' AND pov_id IS NULL AND kind LIKE '%unmatched%'
        ORDER BY id
      `)
        .all() as { id: string }[];
    },
    earliestPendingWins() {
      return database
        .prepare(`
        SELECT opportunityId, povId, winOn, primeSeId, teamId FROM (
          SELECT p.opportunity_id AS opportunityId, p.id AS povId, c.win_on AS winOn,
            c.accountable_se_id AS primeSeId, c.team_id AS teamId,
            ROW_NUMBER() OVER (PARTITION BY p.opportunity_id ORDER BY c.win_on, p.id) AS rank
          FROM pov_closures c JOIN povs p ON p.id = c.pov_id
          JOIN opportunities o ON o.id = p.opportunity_id WHERE o.outcome = 'pending' AND c.outcome = 'technical_win'
        ) WHERE rank = 1
      `)
        .all() as {
        opportunityId: string;
        povId: string;
        winOn: string;
        primeSeId: string;
        teamId: string;
      }[];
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
             se.name AS accountableSeName, ${teamDisplayNameSql} AS teamName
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
    assign(id: string, primeSeId: string | null, teamId: string, at: string) {
      database
        .prepare(
          "UPDATE povs SET prime_se_id = ?, team_id = ?, assignment_origin = 'local', updated_at = ? WHERE id = ?",
        )
        .run(primeSeId, teamId, at, id);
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
