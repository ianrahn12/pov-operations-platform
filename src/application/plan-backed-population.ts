import type { DatabaseSync } from "node:sqlite";
import type { Actor } from "../authorization/policy.ts";
import { registryStore } from "../db/registry-store.ts";
import { sourceStore } from "../db/source-store.ts";
import { writeTransaction } from "../db/transactions.ts";
import {
  importHybridMappings,
  requireHybridAdministrator,
  requireHybridWorkspace,
  type HybridMappingSet,
} from "./hybrid-mappings.ts";
import { createPlanWorkspaces } from "./plan-workspaces.ts";
import { createRegistry, WorkspaceError } from "./registry.ts";
import { sourceReconciliation } from "./source-reconciliation.ts";
import { cohortSyntheticSources } from "../sources/cohort-synthetic.ts";

export const planBackedCohortVersion = "plan-backed-v1";
export const planBackedMetadataKey = "plan_backed_cohort";
export function planBackedScenario(
  db: DatabaseSync,
): { generatedAt: string } | undefined {
  const row = db
    .prepare("SELECT value FROM app_metadata WHERE key=?")
    .get(planBackedMetadataKey);
  if (!row) return undefined;
  const value = JSON.parse(String(row.value)) as {
    version: string;
    generatedAt: string;
  };
  if (
    value.version !== planBackedCohortVersion ||
    new Date(value.generatedAt).toISOString() !== value.generatedAt
  )
    throw new Error("invalid_plan_backed_marker");
  return { generatedAt: value.generatedAt };
}
const shift = (on: string, days: number) => {
  const date = new Date(`${on}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

export function populatePlanBackedWorkspace(
  db: DatabaseSync,
  admin: Actor,
  mappings: HybridMappingSet,
  options: { sourceMode: string; consent: boolean; now: string },
) {
  if (!options.consent || new Date(options.now).toISOString() !== options.now)
    throw new WorkspaceError(400, "local_cohort_consent_required");
  const transact = db.isTransaction
    ? <T>(work: () => T): T => work()
    : <T>(work: () => T): T => writeTransaction(db, work);
  return transact(() => {
    requireHybridWorkspace(db, options.sourceMode);
    requireHybridAdministrator(db, admin);
    if (db.prepare("SELECT 1 FROM povs LIMIT 1").get())
      throw new WorkspaceError(409, "local_cohort_requires_empty_registry");
    const sources = sourceStore(db);
    const links = db
      .prepare(
        "SELECT external_id AS planId, opportunity_id AS opportunityId FROM plan_links ORDER BY opportunity_id, external_id",
      )
      .all() as { planId: string; opportunityId: string }[];
    const byOpportunity = new Map<string, string[]>();
    for (const row of links) {
      const ids = byOpportunity.get(row.opportunityId) ?? [];
      ids.push(row.planId);
      byOpportunity.set(row.opportunityId, ids);
    }
    if (links.length !== 24 || byOpportunity.size !== 23)
      throw new WorkspaceError(409, "accepted_plan_cohort_changed");
    const noPlan = mappings.rows
      .filter((r) => !byOpportunity.has(r.opportunityId))
      .sort((a, b) => a.opportunityId.localeCompare(b.opportunityId))
      .find(
        (r) =>
          mappings.rows.filter(
            (other) =>
              other.accountName === r.accountName &&
              other.opportunityName === r.opportunityName,
          ).length === 1,
      );
    if (!noPlan)
      throw new WorkspaceError(409, "planless_opportunity_unavailable");
    const selected = [...byOpportunity.keys()]
      .sort()
      .map((id) => mappings.rows.find((r) => r.opportunityId === id));
    if (selected.some((r) => !r))
      throw new WorkspaceError(409, "cohort_staffing_unavailable");
    const rows = [...(selected as HybridMappingSet["rows"]), noPlan];
    if (
      mappings.id !== "purple-synthetic-staffing-v2" ||
      mappings.rows.some((row) => row.teamId !== "fixture-team-dispatch")
    )
      throw new WorkspaceError(409, "cohort_staffing_version_required");
    const prior = db
      .prepare(
        "SELECT value FROM app_metadata WHERE key='approved_hybrid_mappings'",
      )
      .get();
    if (
      prior &&
      JSON.stringify(JSON.parse(String(prior.value)).set) !==
        JSON.stringify(mappings)
    )
      throw new WorkspaceError(409, "cohort_requires_isolated_mapping_set");
    db.exec(`
    UPDATE teams SET name='Moveworks', org_scope_id=NULL WHERE id='fixture-team-dispatch';
    UPDATE teams SET name='Core', org_scope_id=NULL WHERE id='fixture-team-observatory';
    INSERT OR IGNORE INTO teams(id,name) VALUES ('team-ai-foundry','AI Foundry');
    UPDATE people SET team_id='team-ai-foundry', practice=NULL WHERE id IN ('practice-foundry-ams','practice-foundry-international');
    UPDATE people SET team_id='fixture-team-observatory', practice=NULL WHERE id IN ('practice-core-ams','practice-core-international');
    UPDATE people SET team_id='fixture-team-dispatch' WHERE id='fixture-se-observatory';
  `);
    importHybridMappings(db, admin, mappings, {
      sourceMode: options.sourceMode,
      consent: true,
      now: options.now,
    });
    const store = registryStore(db);
    const transactional = {
      ...store,
      transact: <T>(write: () => T): T => write(),
    };
    let nextId = "";
    const registry = createRegistry(transactional, {
      sourceMode: "hybrid",
      now: () => options.now,
      nextPovId: () => nextId,
    });
    const plans = createPlanWorkspaces(
      db,
      () => options.now,
      transactional.transact,
    );
    const on = options.now.slice(0, 10);
    const assignments: {
      povId: string;
      opportunityId: string;
      name: string;
      primarySeId: string;
      teamId: string;
      planIds: string[];
      appliedPlanId: string | null;
      contributorId: string | null;
    }[] = [];
    rows.forEach((row, index) => {
      const actor: Actor = {
        id: row.primeSeId,
        role: "se",
        managedTeamIds: [],
      };
      nextId = `${planBackedCohortVersion}:${row.opportunityId}`;
      const name = `${row.accountName} — ${row.opportunityName}`;
      registry.register(actor, {
        opportunityId: row.opportunityId,
        name,
        type: index % 2 ? "labs" : "traditional",
      });
      registry.assign(admin, nextId, row.primeSeId, row.teamId);
      const planIds = byOpportunity.get(row.opportunityId) ?? [];
      for (const planId of planIds) {
        const plan = sources.read({
          source: "purple_pages",
          externalId: planId,
        });
        if (plan?.kind !== "plan")
          throw new WorkspaceError(409, "accepted_plan_missing");
        plans.link(actor, nextId, planId, {
          expectedRevision: plan.revision ?? null,
          reason: "Select accepted plan for this CRM engagement",
        });
      }
      const appliedPlanId = planIds[0] ?? null;
      if (appliedPlanId) {
        const plan = sources.read({
          source: "purple_pages",
          externalId: appliedPlanId,
        });
        if (plan?.kind !== "plan")
          throw new WorkspaceError(409, "accepted_plan_missing");
        plans.apply(actor, nextId, appliedPlanId, {
          expectedRevision: plan.revision ?? null,
          expectedWorkspaceRevision: plans.view(actor, nextId)
            .workspaceRevision,
          reason: "Use selected plan scope and criteria for execution",
        });
      }
      const contributorId =
        index < 12
          ? null
          : `${index < 18 ? "practice-foundry" : "practice-core"}-${index % 2 ? "international" : "ams"}`;
      if (contributorId)
        registry.contributor(admin, nextId, contributorId, "collaborator");
      const phase = index % 8;
      const detail = registry.detail(actor, nextId);
      registry.editExecution(actor, nextId, {
        name,
        lifecycle:
          index === 23 || phase === 0
            ? "planned"
            : phase === 2
              ? "on_hold"
              : "active",
        plannedStartOn: shift(on, -10),
        actualStartOn: index === 23 || phase === 0 ? null : shift(on, -7),
        targetCompletionOn: shift(on, phase === 1 ? -1 : 7),
        scope: detail.scope,
        nextSteps: "Review measured results with the evaluation champion.",
        risks:
          phase === 1 ? "Schedule risk requires a revised review date." : null,
        criteria: detail.criteria.map(
          ({ text, target, mandatory, result, evidence }) => ({
            text,
            target,
            mandatory,
            result,
            evidence,
          }),
        ),
        productIds: ["moveworks"],
      });
      registry.effort(actor, nextId, { workDate: on, minutes: 60 });
      if (contributorId)
        registry.effort(
          { id: contributorId, role: "se", managedTeamIds: [] },
          nextId,
          { workDate: on, minutes: 30 },
        );
      if (phase === 1)
        registry.risk(
          actor,
          nextId,
          "Schedule review needs management attention.",
        );
      const environments = cohortSyntheticSources(
        sources.all("purple_crm"),
        [
          {
            id: nextId,
            opportunityId: row.opportunityId,
            type: index % 2 ? "labs" : "traditional",
          },
        ],
        on,
      );
      if (environments.deferred.length)
        throw new WorkspaceError(409, "cohort_environment_crm_missing");
      const accepted = sourceReconciliation(db, admin.id, options.now).accept([
        ...environments.evalInstances,
        ...environments.labs,
      ]);
      if (accepted.conflicting || accepted.unmatched)
        throw new WorkspaceError(409, "cohort_environment_link_failed");
      if (phase >= 4 && index !== 23) {
        const outcome =
          phase === 4
            ? "technical_win"
            : phase === 5
              ? "technical_loss"
              : phase === 6
                ? "inconclusive"
                : "cancelled";
        registry.close(actor, nextId, {
          outcome,
          completedOn: on,
          rationale: "Evaluation review recorded with the current results.",
          evidence:
            outcome === "technical_win"
              ? {
                  acknowledgmentStatus: "pending",
                  acknowledgmentEvidence: null,
                  supportingNotes:
                    "Champion review pending; source criteria retained in the snapshot.",
                  objections: "No additional objections recorded.",
                  commercialNextSteps:
                    "Confirm next commercial review with the account team.",
                }
              : null,
        });
      }
      assignments.push({
        povId: nextId,
        opportunityId: row.opportunityId,
        name,
        primarySeId: actor.id,
        teamId: row.teamId,
        planIds,
        appliedPlanId,
        contributorId,
      });
    });
    db.prepare("INSERT INTO app_metadata(key, value) VALUES (?, ?)").run(
      planBackedMetadataKey,
      JSON.stringify({
        version: planBackedCohortVersion,
        generatedAt: options.now,
      }),
    );
    db.prepare(
      "UPDATE workspace_state SET staged_source_revision=1 WHERE id=1",
    ).run();
    return { version: planBackedCohortVersion, preparedOn: on, assignments };
  });
}
