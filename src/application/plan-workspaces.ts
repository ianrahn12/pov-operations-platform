import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  type Actor,
  canEditExecution,
  canResolvePovSource,
  povReadAccess,
} from "../authorization/policy.ts";
import type { PurplePlan } from "../contracts/sources.ts";
import { registryStore } from "../db/registry-store.ts";
import { sourceStore } from "../db/source-store.ts";
import { writeTransaction } from "../db/transactions.ts";
import { WorkspaceError } from "./registry.ts";
import { sourceReconciliation } from "./source-reconciliation.ts";

export type PlanSelectionInput = {
  expectedRevision: string | null;
  reason: string;
};
export type PlanApplyInput = PlanSelectionInput & {
  expectedWorkspaceRevision: string;
};

export function createPlanWorkspaces(
  db: DatabaseSync,
  now: () => string,
  transact: <T>(work: () => T) => T = (work) => writeTransaction(db, work),
) {
  const registry = registryStore(db);
  const sources = sourceStore(db);
  function target(actor: Actor, povId: string) {
    const pov = registry.find(povId);
    if (!pov) throw new WorkspaceError(404, "pov_not_found");
    const subject = {
      primeSeId: pov.primeSeId,
      teamId: pov.teamId,
      closed: pov.lifecycle === "closed",
      everAssigned: pov.everAssigned === 1,
      contributorIds: registry.contributors(povId),
    };
    if (povReadAccess(actor, subject) !== "full")
      throw new WorkspaceError(404, "pov_not_found");
    return { pov, subject };
  }
  function snapshot(povId: string) {
    const pov = registry.find(povId);
    if (!pov) throw new WorkspaceError(404, "pov_not_found");
    return {
      scope: pov.scope,
      criteria: registry
        .criteria(povId)
        .map(({ text, target, mandatory, result, evidence }) => ({
          text,
          target,
          mandatory,
          result,
          evidence,
        })),
    };
  }
  const digest = (value: unknown) =>
    createHash("sha256").update(JSON.stringify(value)).digest("hex");
  function validated(
    povId: string,
    externalId: string,
    expectedRevision: string | null,
  ) {
    const plan = sources.read({ source: "purple_pages", externalId });
    if (plan?.kind !== "plan") throw new WorkspaceError(404, "plan_not_found");
    if ((plan.revision ?? null) !== expectedRevision)
      throw new WorkspaceError(409, "plan_revision_changed");
    const reconcile = sourceReconciliation(db, "", now());
    const match = reconcile.relationship(plan.relationship, true);
    const pov = registry.find(povId);
    if (!pov) throw new WorkspaceError(404, "pov_not_found");
    const linked = reconcile.linked(plan.key);
    const conflict = db
      .prepare(
        "SELECT 1 FROM reconciliation_issues WHERE source_system = 'purple_pages' AND external_id = ? AND status = 'open' AND kind NOT IN ('unmatched', 'ambiguous')",
      )
      .get(externalId);
    if (
      typeof match === "string" ||
      match.opportunityId !== pov.id ||
      linked?.opportunityId !== pov.id ||
      (linked.povId !== null && linked.povId !== povId) ||
      (plan.canonicalPovId && plan.canonicalPovId !== povId) ||
      conflict
    )
      throw new WorkspaceError(409, "incompatible_plan_target");
    return plan;
  }
  function reason(input: PlanSelectionInput) {
    if (
      typeof input.reason !== "string" ||
      !input.reason.trim() ||
      input.reason.trim().length > 500 ||
      (input.expectedRevision !== null &&
        typeof input.expectedRevision !== "string")
    )
      throw new WorkspaceError(400, "invalid_plan_selection");
    return input.reason.trim();
  }
  function view(actor: Actor, povId: string) {
    const { pov, subject } = target(actor, povId);
    const availablePlans = (
      db
        .prepare(
          "SELECT external_id AS id FROM plan_links WHERE opportunity_id = ? AND (pov_id IS NULL OR pov_id = ?) ORDER BY external_id",
        )
        .all(pov.id, povId) as { id: string }[]
    ).flatMap(({ id }) => {
      const record = sources.read({ source: "purple_pages", externalId: id });
      if (record?.kind !== "plan") return [];
      try {
        validated(povId, id, record.revision ?? null);
      } catch {
        return [];
      }
      const linked =
        sourceReconciliation(db, actor.id, now()).linked(record.key)?.povId ===
        povId;
      return [
        {
          id,
          title: record.title,
          scope: record.scope,
          criteria: record.criteria,
          revision: record.revision ?? null,
          linked,
        },
      ];
    });
    const last = db
      .prepare(
        "SELECT external_id AS planId, revision, applied_at AS appliedAt, actor_id AS actorId FROM plan_applications WHERE pov_id = ? ORDER BY rowid DESC LIMIT 1",
      )
      .get(povId) as
      | {
          planId: string;
          revision: string | null;
          appliedAt: string;
          actorId: string;
        }
      | undefined;
    return {
      availablePlans,
      canApplyPlan: canEditExecution(actor, subject),
      canLinkPlan: !subject.closed && canResolvePovSource(actor, subject),
      workspaceRevision: digest(snapshot(povId)),
      scopeProvenance: last ?? null,
    };
  }
  function link(
    actor: Actor,
    povId: string,
    externalId: string,
    input: PlanSelectionInput,
  ) {
    return transact(() => {
      const why = reason(input);
      const { pov, subject } = target(actor, povId);
      if (subject.closed || !canResolvePovSource(actor, subject))
        throw new WorkspaceError(403, "source_resolution_denied");
      const plan = validated(povId, externalId, input.expectedRevision);
      const at = now();
      const reconcile = sourceReconciliation(db, actor.id, at);
      if (reconcile.linked(plan.key)?.povId === povId)
        return { status: "unchanged" };
      reconcile.link(plan.key, pov.id, povId, why);
      db.prepare(
        "INSERT INTO link_decisions(source_system, external_id, disposition, pov_id, actor_id, decided_at, reason) VALUES ('purple_pages', ?, 'link', ?, ?, ?, ?) ON CONFLICT(source_system, external_id) DO UPDATE SET disposition='link', pov_id=excluded.pov_id, actor_id=excluded.actor_id, decided_at=excluded.decided_at, reason=excluded.reason",
      ).run(externalId, povId, actor.id, at, why);
      sources.clearIssues(plan.key, at);
      reconcile.audit(
        plan.key,
        povId,
        "plan_selection_recorded",
        null,
        { revision: plan.revision ?? null, povId },
        why,
      );
      return { status: "linked" };
    });
  }
  function apply(
    actor: Actor,
    povId: string,
    externalId: string,
    input: PlanApplyInput,
  ) {
    return transact(() => {
      const why = reason(input);
      const { subject } = target(actor, povId);
      if (!canEditExecution(actor, subject))
        throw new WorkspaceError(403, "execution_forbidden");
      const plan: PurplePlan = validated(
        povId,
        externalId,
        input.expectedRevision,
      );
      if (
        sourceReconciliation(db, actor.id, now()).linked(plan.key)?.povId !==
        povId
      )
        throw new WorkspaceError(409, "plan_not_linked");
      const scope = plan.scope?.trim() || null;
      const criteria = (plan.criteria ?? []).map((c) => ({
        text: c.text.trim(),
        target: c.target?.trim() || null,
        mandatory: c.mandatory ?? false,
        result: c.result?.trim() || null,
        evidence: c.evidence?.trim() || null,
      }));
      if (
        criteria.length > 50 ||
        criteria.some((c) => !c.text.trim() || c.text.length > 1500) ||
        (plan.scope?.length ?? 0) > 1500
      )
        throw new WorkspaceError(409, "plan_content_not_editable");
      const criteriaJson = JSON.stringify(criteria);
      const previous = db
        .prepare(
          "SELECT external_id AS planId, revision, scope, criteria_json AS criteria FROM plan_applications WHERE pov_id = ? ORDER BY rowid DESC LIMIT 1",
        )
        .get(povId) as
        | {
            planId: string;
            revision: string | null;
            scope: string | null;
            criteria: string;
          }
        | undefined;
      // Only the current application is a replay; historical content can recur.
      if (
        previous?.planId === externalId &&
        previous.revision === input.expectedRevision &&
        previous.scope === scope &&
        previous.criteria === criteriaJson
      )
        return { status: "unchanged" };
      const before = snapshot(povId);
      if (digest(before) !== input.expectedWorkspaceRevision)
        throw new WorkspaceError(409, "workspace_revision_changed");
      if (
        previous
          ? digest(before) !==
            digest({
              scope: previous.scope,
              criteria: JSON.parse(previous.criteria),
            })
          : before.scope !== null || before.criteria.length !== 0
      )
        throw new WorkspaceError(409, "manual_plan_content_conflict");
      const at = now();
      db.prepare(
        "UPDATE povs SET scope = ?, meaningful_updated_at = ?, updated_at = ? WHERE id = ?",
      ).run(scope, at, at, povId);
      db.prepare("DELETE FROM success_criteria WHERE pov_id = ?").run(povId);
      const add = db.prepare(
        "INSERT INTO success_criteria(id, pov_id, text, target, mandatory, result, evidence, position, source_plan_id, source_revision, source_criterion_id, source_position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      );
      criteria.forEach((c, i) => {
        add.run(
          randomUUID(),
          povId,
          c.text,
          c.target,
          Number(c.mandatory),
          c.result,
          c.evidence,
          i,
          externalId,
          plan.revision ?? null,
          plan.criteria?.[i]?.sourceId ?? null,
          i,
        );
      });
      db.prepare(
        "INSERT INTO plan_applications(id, pov_id, external_id, revision, scope, criteria_json, actor_id, applied_at, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(
        randomUUID(),
        povId,
        externalId,
        plan.revision ?? null,
        scope,
        criteriaJson,
        actor.id,
        at,
        why,
      );
      sourceReconciliation(db, actor.id, at).audit(
        plan.key,
        povId,
        "plan_applied",
        before,
        {
          revision: plan.revision ?? null,
          scope: scope,
          criteria: (plan.criteria ?? []).map((c, position) => ({
            ...c,
            position,
          })),
        },
        why,
      );
      return { status: "applied" };
    });
  }
  return { view, link, apply };
}
