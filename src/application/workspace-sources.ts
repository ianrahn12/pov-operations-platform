import type { DatabaseSync } from "node:sqlite";
import {
  type Actor,
  canResolvePovSource,
  povReadAccess,
} from "../authorization/policy.ts";
import type { SourceMode } from "../config.ts";
import {
  type IntegrationSourcesView,
  type PovSourcesView,
  type SourceIssue,
  type SourceRun,
  sourceNames,
  workspaceResetConfirmation,
} from "../contracts/source-workspace.ts";
import type {
  SourceAdapter,
  SourceKey,
  SourceRecord,
  SourceSystem,
} from "../contracts/sources.ts";
import {
  initializeOfflineFixtures,
  readOfflineFixtureBaseline,
  seedOfflineFixtureBaseline,
  seedSourcePersonas,
} from "../db/fixture-seed.ts";
import { registryStore } from "../db/registry-store.ts";
import { povDisplayNameSql } from "../db/display-labels.ts";
import {
  classifyReconciliation,
  readPovSourceRequirements,
} from "../db/source-requirements.ts";
import { sourceStore } from "../db/source-store.ts";
import { writeTransaction } from "../db/transactions.ts";
import {
  applyHybridMappingsInTransaction,
  populationMetadataKey,
  storedHybridMappings,
} from "./hybrid-mappings.ts";
import {
  createFixtureSourceAdapters,
  FIXTURE_SEED_ANCHOR,
  FIXTURE_STAGES,
} from "../sources/fixtures.ts";
import {
  createPurpleCrmAdapter,
  createPurplePagesAdapter,
  type PurpleReadConfig,
  PurpleReadError,
} from "../sources/purple/index.ts";
import { stagedSyntheticSources } from "../sources/staged-synthetic.ts";
import { cohortSyntheticSources } from "../sources/cohort-synthetic.ts";
import {
  planBackedEnvironmentDates,
  planBackedScenario,
  planBackedMetadataKey,
  populatePlanBackedWorkspace,
} from "./plan-backed-population.ts";
import { requireAdministrator, WorkspaceError } from "./registry.ts";
import { sourceReconciliation } from "./source-reconciliation.ts";
import {
  createPlanWorkspaces,
  type PlanSelectionInput,
  type PlanApplyInput,
} from "./plan-workspaces.ts";

export const sourceSystems = Object.keys(sourceNames) as SourceSystem[];

type Config =
  | { sourceMode: "offline" }
  | { sourceMode: "hybrid"; purpleSuite?: PurpleReadConfig };
type Action = "sync" | "advance" | "replay";
type Decision = {
  disposition: "link" | "unlink" | "dismiss";
  reason: string;
  povId?: string;
};
type Options = {
  adapters?: Partial<Record<SourceSystem, SourceAdapter>>;
  now?: () => string;
};

function workspaceState(database: DatabaseSync) {
  return database
    .prepare(`
    SELECT source_mode AS mode, seed_anchor AS seedAnchor, staged_source_revision AS revision
    FROM workspace_state WHERE id = 1
  `)
    .get() as { mode: SourceMode; seedAnchor: string | null; revision: number };
}

export async function initializeSourceWorkspace(database: DatabaseSync) {
  const state = workspaceState(database);
  if (state.mode === "offline") return initializeOfflineFixtures(database);
  if (state.seedAnchor !== null) return;
  writeTransaction(database, () => {
    if (workspaceState(database).seedAnchor !== null) return;
    seedSourcePersonas(database);
    database
      .prepare("UPDATE workspace_state SET seed_anchor = ? WHERE id = 1")
      .run(FIXTURE_SEED_ANCHOR);
  });
}

const sourceBusy = new WeakSet<DatabaseSync>();

export function createWorkspaceSources(
  database: DatabaseSync,
  config: Config,
  options: Options = {},
) {
  const mode = config.sourceMode;
  if (workspaceState(database).mode !== mode)
    throw new Error("source_workspace_mode_mismatch");
  if (
    mode === "hybrid" &&
    !config.purpleSuite &&
    (!options.adapters?.purple_crm || !options.adapters.purple_pages)
  )
    throw new Error("hybrid_sources_not_configured");
  const now = options.now ?? (() => new Date().toISOString());
  const store = sourceStore(database);
  const planWorkspace = createPlanWorkspaces(database, now);
  const registry = registryStore(database);
  const purple =
    mode === "hybrid" && config.purpleSuite
      ? {
          purple_crm: createPurpleCrmAdapter(config.purpleSuite),
          purple_pages: createPurplePagesAdapter(config.purpleSuite),
        }
      : undefined;
  const label = (source: SourceSystem) =>
    mode === "offline"
      ? "fixture"
      : source === "purple_crm" || source === "purple_pages"
        ? "live"
        : "synthetic";
  const isDependent = (source: SourceSystem) => source !== "purple_crm";

  function status(
    actor: Actor,
  ): IntegrationSourcesView & { lastSuccessfulSyncAt: string | null } {
    requireAdministrator(actor);
    const crmStale =
      mode === "hybrid" &&
      Boolean(store.lastSuccess("purple_crm")) &&
      store.attempt("purple_crm")?.status !== "succeeded";
    return {
      ...registry.integration(),
      environmentScenario: planBackedScenario(database)
        ? "plan_backed"
        : "staged",
      mode,
      grantCount: Number(
        database.prepare("SELECT COUNT(*) AS n FROM labs_grants").get()?.n,
      ),
      sources: sourceSystems.map((source) => {
        const attempt = store.attempt(source) ?? null;
        const lastSuccessfulSyncAt = store.lastSuccess(source) ?? null;
        return {
          source,
          label: label(source),
          attempt,
          lastSuccessfulSyncAt,
          stale:
            (lastSuccessfulSyncAt !== null &&
              attempt?.status !== "succeeded") ||
            (crmStale &&
              isDependent(source) &&
              (lastSuccessfulSyncAt !== null ||
                source === "eval_instances" ||
                source === "labs")),
        };
      }),
      issues: issueTargets(),
    };
  }

  async function exclusive<Result>(work: () => Promise<Result>) {
    if (sourceBusy.has(database))
      throw new WorkspaceError(409, "source_operation_in_progress");
    sourceBusy.add(database);
    try {
      return await work();
    } finally {
      sourceBusy.delete(database);
    }
  }

  function synthetic(revision: number, anchor: string) {
    const scenario = planBackedScenario(database);
    if (scenario) {
      const targets = database
        .prepare(
          "SELECT id, opportunity_id AS opportunityId, type, created_at AS registeredAt FROM povs WHERE id LIKE 'plan-backed-v1:%' ORDER BY id",
        )
        .all() as {
        id: string;
        opportunityId: string;
        type: "traditional" | "labs";
        registeredAt: string;
      }[];
      if (targets.length !== 24)
        throw new Error("plan_backed_cohort_incomplete");
      return cohortSyntheticSources(
        store.all("purple_crm"),
        targets.map(({ registeredAt, ...target }) => ({
          ...target,
          ...planBackedEnvironmentDates(registeredAt, scenario.generatedAt),
        })),
      );
    }
    return stagedSyntheticSources(store.all("purple_crm"), revision, anchor);
  }

  async function pull(source: SourceSystem, revision: number, anchor: string) {
    const injected = options.adapters?.[source];
    const fixtures = createFixtureSourceAdapters(
      FIXTURE_STAGES[revision] ?? "replacement",
    );
    const configured =
      mode === "offline"
        ? {
            purple_crm: fixtures.crm,
            purple_pages: fixtures.pages,
            eval_instances: fixtures.evalInstances,
            labs: fixtures.labs,
          }
        : purple;
    const adapter: SourceAdapter | undefined =
      injected ?? configured?.[source as keyof typeof configured];
    if (adapter) {
      if (adapter.source !== source) throw new Error("invalid_adapter");
      return adapter.pull(store.checkpoint(source) ?? undefined);
    }
    const generated = synthetic(revision, anchor);
    return {
      records:
        source === "eval_instances" ? generated.evalInstances : generated.labs,
    };
  }

  function validated(
    source: SourceSystem,
    batch: Awaited<ReturnType<typeof pull>>,
  ) {
    const keys = new Set<string>();
    const kinds: Record<SourceSystem, readonly SourceRecord["kind"][]> = {
      purple_crm: ["account", "opportunity"],
      purple_pages: ["plan"],
      eval_instances: ["eval_request", "eval_instance"],
      labs: ["labs_grant"],
    };
    if (
      !Array.isArray(batch.records) ||
      (batch.nextCheckpoint !== undefined &&
        typeof batch.nextCheckpoint !== "string")
    )
      throw new Error("invalid_batch");
    for (const record of batch.records) {
      if (
        !record?.key ||
        record.key.source !== source ||
        !kinds[source].includes(record.kind) ||
        record.provenance !== label(source) ||
        typeof record.key.externalId !== "string" ||
        !record.key.externalId.trim() ||
        keys.has(record.key.externalId)
      )
        throw new Error("invalid_batch");
      keys.add(record.key.externalId);
    }
    return batch;
  }

  function stableEvalFeed(records: readonly SourceRecord[]) {
    const retired = new Map(
      store
        .all("eval_instances")
        .flatMap((record) =>
          record.kind === "eval_instance" && record.status === "retired"
            ? [[record.key.externalId, record] as const]
            : [],
        ),
    );
    // Missing replacements remain stored. A baseline may update relationships
    // and other current facts, but cannot resurrect an accepted retired member.
    return records.map((record) => {
      const prior = retired.get(record.key.externalId);
      return record.kind === "eval_instance" && prior
        ? {
            ...record,
            status: prior.status,
            retiredOn: prior.retiredOn,
            ...(record.status !== "retired"
              ? {
                  revision: prior.revision,
                  provisionedOn: prior.provisionedOn,
                }
              : {}),
          }
        : record;
    });
  }

  async function sync(
    actor: Actor,
    source: SourceSystem = "eval_instances",
    action: Action = "sync",
  ) {
    requireAdministrator(actor);
    return exclusive(async () => {
      const { revision, seedAnchor } = workspaceState(database);
      const next =
        source !== "eval_instances"
          ? revision
          : action === "advance"
            ? Math.min(revision + 1, FIXTURE_STAGES.length - 1)
            : revision;
      const stableEval = source === "eval_instances" && action === "sync";
      const startedAt = now();
      const failed = (status: "failed" | "blocked", error: string) => {
        const result: SourceRun = {
          status,
          error,
          startedAt,
          finishedAt: now(),
          processed: 0,
          matched: 0,
          added: 0,
          unmatched: 0,
          conflicting: 0,
        };
        writeTransaction(database, () =>
          store.finish(source, mode, label(source), result),
        );
      };
      if (
        mode === "hybrid" &&
        isDependent(source) &&
        !store.lastSuccess("purple_crm")
      ) {
        failed(
          "blocked",
          "Sync Purple CRM successfully before importing dependent records.",
        );
        return status(actor);
      }
      if (
        mode === "hybrid" &&
        source === "purple_pages" &&
        store.attempt("purple_crm")?.status !== "succeeded"
      ) {
        failed(
          "blocked",
          "The latest Purple CRM refresh failed. Retained records are last known.",
        );
        return status(actor);
      }
      if (
        mode === "hybrid" &&
        (source === "eval_instances" || source === "labs")
      ) {
        let approved = false;
        try {
          approved = storedHybridMappings(database) !== undefined;
        } catch {
          approved = false;
        }
        if (!approved) {
          failed(
            "blocked",
            "Import the approved Hybrid staffing mappings before syncing Eval Instances or Labs. Discovery snapshots staffing only when a POV is created.",
          );
          return status(actor);
        }
      }
      try {
        const batch = validated(
          source,
          await pull(
            source,
            stableEval ? 2 : next,
            seedAnchor ?? FIXTURE_SEED_ANCHOR,
          ),
        );
        writeTransaction(database, () => {
          const finishedAt = now();
          const counts = sourceReconciliation(
            database,
            actor.id,
            finishedAt,
          ).accept(stableEval ? stableEvalFeed(batch.records) : batch.records);
          store.finish(
            source,
            mode,
            label(source),
            {
              ...counts,
              status: "succeeded",
              error: null,
              startedAt,
              finishedAt,
            },
            batch.nextCheckpoint,
          );
          if (source === "eval_instances" && next !== revision) {
            database
              .prepare(
                "UPDATE workspace_state SET staged_source_revision = ? WHERE id = 1",
              )
              .run(next);
          }
        });
      } catch (error) {
        failed(
          "failed",
          error instanceof PurpleReadError
            ? error.message
            : "The source batch could not be accepted. Previously accepted data is unchanged.",
        );
      }
      return status(actor);
    });
  }

  function subject(povId: string) {
    const pov = registry.find(povId);
    if (!pov) throw new WorkspaceError(404, "pov_not_found");
    return {
      teamId: pov.teamId,
      primeSeId: pov.primeSeId,
      contributorIds: registry.contributors(povId),
      closed: pov.lifecycle === "closed",
      everAssigned: pov.everAssigned === 1,
    };
  }

  function allowPov(actor: Actor, povId: string, mutation = false) {
    const access = subject(povId);
    const visibility = povReadAccess(actor, access);
    if (visibility === "none") throw new WorkspaceError(404, "pov_not_found");
    if (mutation && !canResolvePovSource(actor, access))
      throw new WorkspaceError(403, "source_resolution_denied");
    if (visibility !== "full")
      throw new WorkspaceError(403, "source_records_denied");
    return canResolvePovSource(actor, access);
  }

  function issueTargets(povId?: string): SourceIssue[] {
    return store.issues(povId).map((issue) => {
      if (!issue.source || !issue.externalId || !issue.opportunityId)
        return issue;
      const record = store.read({
        source: issue.source,
        externalId: issue.externalId,
      });
      if (
        record?.kind !== "eval_request" &&
        record?.kind !== "labs_grant" &&
        record?.kind !== "plan"
      )
        return issue;
      if (!record.relationship.accountId && !record.relationship.opportunityId)
        return issue;
      const type =
        record.kind === "eval_request"
          ? "traditional"
          : record.kind === "labs_grant"
            ? "labs"
            : null;
      const candidates = database
        .prepare(`
        SELECT id, ${povDisplayNameSql()} AS label FROM povs p WHERE opportunity_id = ?
          AND (lifecycle <> 'closed' OR id = ?) AND (? IS NULL OR type = ?) AND (? IS NULL OR id = ?)
        ORDER BY name, id
      `)
        .all(
          issue.opportunityId,
          issue.povId,
          type,
          type,
          povId ?? null,
          povId ?? null,
        ) as { id: string; label: string }[];
      return { ...issue, candidates };
    });
  }

  function povSources(actor: Actor, povId: string): PovSourcesView {
    const canResolve = allowPov(actor, povId);
    const planIds = database
      .prepare(
        "SELECT external_id AS id FROM plan_links WHERE pov_id = ? ORDER BY external_id",
      )
      .all(povId);
    const grants = database
      .prepare(`
      SELECT g.external_id AS id, g.sandbox_reference AS sandboxReference, g.status,
        g.granted_on AS grantedOn, g.ends_on AS endsOn FROM environment_links l JOIN labs_grants g ON g.external_id = l.external_id
      WHERE l.pov_id = ? AND l.source_system = 'labs' ORDER BY g.external_id
    `)
      .all(povId) as {
      id: string;
      sandboxReference: string | null;
      status: string;
      grantedOn: string | null;
      endsOn: string | null;
    }[];
    const issues = canResolve ? issueTargets(povId) : store.issues(povId);
    const requirements = readPovSourceRequirements(database, povId);
    if (!requirements) throw new WorkspaceError(404, "pov_not_found");
    return {
      canResolve,
      ...planWorkspace.view(actor, povId),
      requirements,
      issues,
      status: classifyReconciliation(requirements.complete, issues),
      plans: planIds.flatMap(({ id }) => {
        const plan = store.read({
          source: "purple_pages",
          externalId: String(id),
        });
        return plan?.kind === "plan"
          ? [
              {
                id: plan.key.externalId,
                revision: plan.revision ?? null,
                title: plan.title,
                scope: plan.scope,
                criteria: plan.criteria,
              },
            ]
          : [];
      }),
      environments: registry.environments(povId).map((group) => ({
        ...group,
        provenance:
          store.read({
            source: "eval_instances",
            externalId: group.request.externalId,
          })?.provenance ?? null,
      })),
      grants: grants.map((grant) => ({
        ...grant,
        provenance:
          store.read({ source: "labs", externalId: grant.id })?.provenance ??
          null,
      })),
    };
  }

  function resolution(
    actor: Actor,
    key: SourceKey,
    input: Decision,
    scopedPovId?: string,
    issueId?: string,
  ) {
    if (sourceBusy.has(database))
      throw new WorkspaceError(409, "source_operation_in_progress");
    return writeTransaction(database, () => {
      const at = now();
      const reconcile = sourceReconciliation(database, actor.id, at);
      const current = reconcile.linked(key);
      const issue = issueId
        ? store
            .issues(scopedPovId)
            .find(
              (row) =>
                row.id === issueId &&
                row.source === key.source &&
                row.externalId === key.externalId,
            )
        : undefined;
      if (issueId && !issue)
        throw new WorkspaceError(404, "source_issue_not_found");
      if (scopedPovId) {
        allowPov(actor, scopedPovId, true);
        if (!issue && current?.povId !== scopedPovId)
          throw new WorkspaceError(404, "source_record_not_found");
        if (input.povId && input.povId !== scopedPovId)
          throw new WorkspaceError(403, "source_resolution_denied");
      } else requireAdministrator(actor);
      const povId =
        scopedPovId ?? input.povId ?? current?.povId ?? issue?.povId ?? null;
      const record = store.read(key);
      if (input.disposition === "link") {
        if (
          !povId ||
          !record ||
          !("relationship" in record) ||
          record.kind === "eval_instance"
        ) {
          throw new WorkspaceError(409, "source_link_unavailable");
        }
        const match = reconcile.relationship(
          record.relationship,
          record.kind === "plan",
        );
        const target = reconcile.target(povId);
        if (
          !target ||
          typeof match === "string" ||
          !match.stable ||
          target.opportunityId !== match.opportunityId ||
          (target.lifecycle === "closed" && current?.povId !== povId) ||
          (record.kind === "eval_request" && target.type !== "traditional") ||
          (record.kind === "labs_grant" && target.type !== "labs")
        )
          throw new WorkspaceError(409, "incompatible_source_target");
        reconcile.link(key, match.opportunityId, povId, input.reason);
      }
      if (input.disposition === "unlink") {
        if (!current?.povId || !record || record.kind === "eval_instance")
          throw new WorkspaceError(409, "source_link_unavailable");
        reconcile.link(key, current.opportunityId, null, input.reason);
      }
      if (
        record &&
        record.kind !== "account" &&
        record.kind !== "opportunity" &&
        record.kind !== "eval_instance" &&
        (input.disposition !== "dismiss" || !current?.povId)
      ) {
        database
          .prepare(`
          INSERT INTO link_decisions(source_system, external_id, disposition, pov_id, actor_id, decided_at, reason)
          VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(source_system, external_id) DO UPDATE SET
            disposition = excluded.disposition, pov_id = excluded.pov_id, actor_id = excluded.actor_id,
            decided_at = excluded.decided_at, reason = excluded.reason
        `)
          .run(
            key.source,
            key.externalId,
            input.disposition,
            current?.povId && input.disposition === "unlink"
              ? current.povId
              : povId,
            actor.id,
            at,
            input.reason,
          );
      }
      if (issue) {
        database
          .prepare(`
          UPDATE reconciliation_issues SET status = ?, decided_by_id = ?, decided_at = ?, disposition = ?, reason = ?
          WHERE id = ?
        `)
          .run(
            input.disposition === "dismiss" ? "dismissed" : "resolved",
            actor.id,
            at,
            input.disposition,
            input.reason,
            issue.id,
          );
      } else if (input.disposition === "link" || input.disposition === "unlink")
        store.clearIssues(key, at);
      if (povId)
        reconcile.audit(
          key,
          povId,
          "source_resolution_recorded",
          null,
          { disposition: input.disposition },
          input.reason,
        );
      return { resolved: true };
    });
  }

  function resolveIssue(
    actor: Actor,
    issueId: string,
    input: Decision,
    povId?: string,
  ) {
    if (povId) allowPov(actor, povId, true);
    else requireAdministrator(actor);
    const issue = store.issues(povId).find((row) => row.id === issueId);
    if (!issue?.source || !issue.externalId)
      throw new WorkspaceError(404, "source_issue_not_found");
    return resolution(
      actor,
      { source: issue.source, externalId: issue.externalId },
      input,
      povId,
      issueId,
    );
  }

  async function reset(actor: Actor, confirmation: unknown) {
    requireAdministrator(actor);
    if (confirmation !== workspaceResetConfirmation)
      throw new WorkspaceError(400, "reset_confirmation_required");
    return exclusive(async () => {
      const baseline =
        mode === "offline" ? await readOfflineFixtureBaseline() : undefined;
      const state = workspaceState(database);
      const cohort =
        mode === "hybrid" ? planBackedScenario(database) : undefined;
      writeTransaction(database, () => {
        const mappings =
          mode === "hybrid" ? storedHybridMappings(database) : undefined;
        database
          .prepare("DELETE FROM app_metadata WHERE key=?")
          .run(populationMetadataKey);
        database
          .prepare("DELETE FROM app_metadata WHERE key=?")
          .run(planBackedMetadataKey);
        database.exec(
          cohort
            ? "DELETE FROM reconciliation_issues WHERE source_system IS NOT 'purple_pages'"
            : "DELETE FROM reconciliation_issues",
        );
        database.exec(`
          DELETE FROM app_metadata WHERE key = 'compact_demo_setup';
          DELETE FROM notifications;
          DELETE FROM risk_rules;
          DELETE FROM link_decisions;
          UPDATE plan_links SET pov_id = NULL;
          DELETE FROM povs;
          DELETE FROM products WHERE id <> 'moveworks';
          DELETE FROM synthetic_org_mappings;
          UPDATE opportunities SET prime_se_id = NULL, team_id = NULL;
          DELETE FROM eval_instances;
          DELETE FROM eval_requests;
          DELETE FROM labs_grants;
          DELETE FROM source_records WHERE source_system IN ('eval_instances', 'labs');
          DELETE FROM source_sync_state WHERE source_system IN ('eval_instances', 'labs');
          DELETE FROM sync_runs WHERE source_system IN ('eval_instances', 'labs');
          UPDATE workspace_state SET staged_source_revision = 0 WHERE id = 1;
        `);
        if (baseline) {
          database.exec(`
            DELETE FROM team_managers;
            DELETE FROM people WHERE NOT EXISTS (SELECT 1 FROM activity_events WHERE actor_id = people.id);
            DELETE FROM teams WHERE NOT EXISTS (SELECT 1 FROM people WHERE team_id = teams.id);
            DELETE FROM org_scopes WHERE NOT EXISTS (SELECT 1 FROM teams WHERE org_scope_id = org_scopes.id);
            DELETE FROM source_sync_state;
            DELETE FROM sync_runs;
            DELETE FROM source_records;
            DELETE FROM opportunities;
            DELETE FROM accounts;
          `);
          seedOfflineFixtureBaseline(database, baseline);
        } else {
          if (mappings) applyHybridMappingsInTransaction(database, mappings);
          if (cohort && mappings) {
            populatePlanBackedWorkspace(database, actor, mappings, {
              sourceMode: "hybrid",
              consent: true,
              now: cohort.generatedAt,
            });
          } else if (store.lastSuccess("purple_crm")) {
            const rebuilt = synthetic(
              1,
              state.seedAnchor ?? FIXTURE_SEED_ANCHOR,
            );
            sourceReconciliation(database, actor.id, now()).accept([
              ...rebuilt.evalInstances,
              ...rebuilt.labs,
            ]);
            database
              .prepare(
                "UPDATE workspace_state SET staged_source_revision = 1 WHERE id = 1",
              )
              .run();
          }
        }
      });
      return status(actor);
    });
  }

  function linkPlan(
    actor: Actor,
    povId: string,
    externalId: string,
    input: PlanSelectionInput,
  ) {
    if (sourceBusy.has(database))
      throw new WorkspaceError(409, "source_operation_in_progress");
    return planWorkspace.link(actor, povId, externalId, input);
  }
  function applyPlan(
    actor: Actor,
    povId: string,
    externalId: string,
    input: PlanApplyInput,
  ) {
    if (sourceBusy.has(database))
      throw new WorkspaceError(409, "source_operation_in_progress");
    return planWorkspace.apply(actor, povId, externalId, input);
  }
  return {
    status,
    sync,
    povSources,
    resolveIssue,
    resolution,
    reset,
    linkPlan,
    applyPlan,
  };
}
