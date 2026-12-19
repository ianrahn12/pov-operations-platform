import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { SourceCounts } from "../contracts/source-workspace.ts";
import type {
  CrmRelationship,
  EvalInstance,
  EvalRequest,
  LabsGrant,
  PurplePlan,
  SourceKey,
  SourceRecord,
} from "../contracts/sources.ts";
import { sourceStore } from "../db/source-store.ts";

type Environment = EvalRequest | LabsGrant;
type Match = { opportunityId: string; stable: boolean };
type Disposition = "link" | "unlink" | "dismiss";
type Result = "matched" | "unmatched" | "conflicting";

export function sourceReconciliation(
  db: DatabaseSync,
  actorId: string,
  at: string,
) {
  const store = sourceStore(db);
  function target(id: string) {
    return db
      .prepare(`
      SELECT id, type, lifecycle, opportunity_id AS opportunityId, prime_se_id AS ownerId
      FROM povs WHERE id = ?
    `)
      .get(id) as
      | {
          id: string;
          type: string;
          lifecycle: string;
          opportunityId: string;
          ownerId: string | null;
        }
      | undefined;
  }

  function relationship(
    ref: CrmRelationship,
    requireNames = false,
  ): Match | string {
    const { accountId, opportunityId, accountName, opportunityName } = ref;
    const select = `SELECT o.id AS opportunityId, a.id AS accountId, a.name AS accountName, o.name AS opportunityName
      FROM opportunities o JOIN accounts a ON a.id = o.account_id`;
    if (accountId !== undefined || opportunityId !== undefined) {
      if (requireNames && (!accountName || !opportunityName))
        return "The CRM account and opportunity names are required.";
      const rows = db
        .prepare(
          `${select} WHERE (? IS NULL OR a.id = ?) AND (? IS NULL OR o.id = ?)`,
        )
        .all(
          accountId ?? null,
          accountId ?? null,
          opportunityId ?? null,
          opportunityId ?? null,
        );
      const matches = rows.filter(
        (row) =>
          (accountName === undefined || row.accountName === accountName) &&
          (opportunityName === undefined ||
            row.opportunityName === opportunityName),
      );
      if (matches.length !== 1 || (!opportunityId && !opportunityName)) {
        return "The supplied CRM references do not identify one matching account and opportunity.";
      }
      return { opportunityId: String(matches[0]?.opportunityId), stable: true };
    }
    if (!accountName || !opportunityName)
      return "A CRM relationship is missing.";
    const matches = db
      .prepare(`${select} WHERE a.name = ? AND o.name = ?`)
      .all(accountName, opportunityName);
    if (matches.length !== 1)
      return matches.length
        ? "More than one CRM opportunity has this exact account and opportunity name pair."
        : "No CRM opportunity has this exact account and opportunity name pair.";
    return { opportunityId: String(matches[0]?.opportunityId), stable: false };
  }

  function flag(
    record: SourceRecord,
    result: Exclude<Result, "matched">,
    details: string,
    opportunityId: string | null = null,
    povId: string | null = null,
    kind: string = result,
  ): Result {
    store.flag(record.key, { kind, details, opportunityId, povId }, at);
    return result;
  }

  function linked(key: SourceKey) {
    if (key.source === "purple_pages") {
      return db
        .prepare(
          "SELECT pov_id AS povId, opportunity_id AS opportunityId FROM plan_links WHERE external_id = ?",
        )
        .get(key.externalId) as
        | { povId: string | null; opportunityId: string }
        | undefined;
    }
    return db
      .prepare(`
      SELECT l.pov_id AS povId, p.opportunity_id AS opportunityId
      FROM environment_links l JOIN povs p ON p.id = l.pov_id
      WHERE l.source_system = ? AND l.external_id = ?
    `)
      .get(key.source, key.externalId) as
      | { povId: string; opportunityId: string }
      | undefined;
  }

  function decision(key: SourceKey) {
    return db
      .prepare(
        "SELECT disposition, pov_id AS povId FROM link_decisions WHERE source_system = ? AND external_id = ?",
      )
      .get(key.source, key.externalId) as
      | { disposition: Disposition; povId: string | null }
      | undefined;
  }

  function audit(
    key: SourceKey,
    povId: string,
    kind: string,
    before: unknown,
    after: unknown,
    reason: string | null = null,
  ) {
    db.prepare(`
      INSERT INTO activity_events(id, pov_id, actor_id, kind, occurred_at, source_system, external_id, before_json, after_json, reason)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      randomUUID(),
      povId,
      actorId,
      kind,
      at,
      key.source,
      key.externalId,
      before === null ? null : JSON.stringify(before),
      after === null ? null : JSON.stringify(after),
      reason,
    );
  }

  function link(
    key: SourceKey,
    opportunityId: string,
    povId: string | null,
    reason: string | null = null,
  ) {
    const previous = linked(key);
    if (previous?.povId === povId && previous.opportunityId === opportunityId)
      return;
    if (key.source === "purple_pages") {
      db.prepare(`
        INSERT INTO plan_links(external_id, opportunity_id, pov_id, linked_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(external_id) DO UPDATE SET pov_id = excluded.pov_id, linked_at = excluded.linked_at
      `).run(key.externalId, opportunityId, povId, at);
    } else if (povId === null) {
      db.prepare(
        "DELETE FROM environment_links WHERE source_system = ? AND external_id = ?",
      ).run(key.source, key.externalId);
    } else {
      db.prepare(`
        INSERT INTO environment_links(source_system, external_id, pov_id, linked_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(source_system, external_id) DO UPDATE SET pov_id = excluded.pov_id, linked_at = excluded.linked_at
      `).run(key.source, key.externalId, povId, at);
    }
    if (previous?.povId && previous.povId !== povId) {
      audit(key, previous.povId, "source_unlinked", previous, null, reason);
    }
    if (povId) {
      audit(
        key,
        povId,
        key.source === "purple_pages" ? "plan_linked" : "environment_linked",
        null,
        { povId },
        reason,
      );
    }
  }

  function crm(
    record: Extract<SourceRecord, { kind: "account" | "opportunity" }>,
  ): Result {
    const { key, name } = record;
    if (record.kind === "account") {
      db.prepare(`
        INSERT INTO accounts(id, name, ae, geo, country, us_major_area) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, ae = excluded.ae, geo = excluded.geo,
          country = excluded.country, us_major_area = excluded.us_major_area
      `).run(
        key.externalId,
        name,
        record.ae ?? null,
        record.geo ?? null,
        record.country ?? null,
        record.usMajorArea ?? null,
      );
    } else {
      const existing = db
        .prepare("SELECT account_id FROM opportunities WHERE id = ?")
        .get(key.externalId);
      if (
        !db
          .prepare("SELECT 1 FROM accounts WHERE id = ?")
          .get(record.accountId) ||
        (existing && existing.account_id !== record.accountId)
      ) {
        return flag(
          record,
          "conflicting",
          "The CRM opportunity account reference is unknown or differs from the accepted relationship.",
        );
      }
      db.prepare(`
        INSERT INTO opportunities(id, account_id, name, ae, stage, value_cents, notes_json, outcome, closed_won_cents, closed_on, forecast_close_on)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, ae = excluded.ae, stage = excluded.stage,
          value_cents = excluded.value_cents, notes_json = excluded.notes_json, outcome = excluded.outcome,
          closed_won_cents = excluded.closed_won_cents, closed_on = excluded.closed_on, forecast_close_on = excluded.forecast_close_on
      `).run(
        key.externalId,
        record.accountId,
        name,
        record.ae ?? null,
        record.stage ?? null,
        record.valueCents ?? null,
        record.notes ? JSON.stringify(record.notes) : null,
        record.outcome ?? null,
        record.closedWonCents ?? null,
        record.closedOn ?? null,
        record.forecastCloseOn ?? null,
      );
    }
    store.save(record, at);
    return "matched";
  }

  function plan(record: PurplePlan): Result {
    const existing = linked(record.key);
    const match = relationship(record.relationship, true);
    if (
      typeof match === "string" ||
      (existing && existing.opportunityId !== match.opportunityId)
    ) {
      return flag(
        record,
        "conflicting",
        typeof match === "string"
          ? match
          : "The plan differs from its accepted CRM opportunity.",
        existing?.opportunityId,
        existing?.povId,
      );
    }
    const local = decision(record.key);
    const canonical = record.canonicalPovId;
    const preferred = existing?.povId ?? (match.stable ? canonical : undefined);
    const selected = preferred ? target(preferred) : undefined;
    if (
      preferred &&
      (!selected ||
        selected.opportunityId !== match.opportunityId ||
        (!existing?.povId && selected.lifecycle === "closed") ||
        (existing?.povId &&
          canonical &&
          canonical !== existing.povId &&
          local?.disposition !== "link"))
    ) {
      return flag(
        record,
        "conflicting",
        "The plan identifies an incompatible POV.",
        match.opportunityId,
        existing?.povId,
      );
    }
    const changed = store.save(record, at);
    const suppressed =
      local?.disposition === "unlink" || local?.disposition === "dismiss";
    let povId = selected?.id ?? null;
    if (!povId && !suppressed && match.stable) {
      const candidates = db
        .prepare(`
        SELECT id FROM povs WHERE opportunity_id = ? AND lifecycle <> 'closed' ORDER BY id
      `)
        .all(match.opportunityId);
      if (candidates.length > 1) {
        link(record.key, match.opportunityId, null);
        return flag(
          record,
          "conflicting",
          "More than one eligible POV is on this CRM opportunity. Select the intended plan target.",
          match.opportunityId,
          null,
          "ambiguous",
        );
      }
      if (candidates[0]) povId = String(candidates[0].id);
    }
    if (changed && existing?.povId)
      audit(record.key, existing.povId, "plan_snapshot_updated", null, {
        revision: record.revision ?? null,
      });
    link(
      record.key,
      match.opportunityId,
      suppressed && !existing?.povId ? null : povId,
    );
    return "matched";
  }

  function discover(
    record: Environment,
    opportunityId: string,
    type: "traditional" | "labs",
  ) {
    const id = `discovered:${record.key.source}:${record.key.externalId}`;
    const row = db
      .prepare(`
      SELECT o.name, COALESCE(o.team_id, team.team_id) AS teamId,
        COALESCE(o.prime_se_id, prime.person_id) AS ownerId, o.prime_se_id AS verifiedOwner
      FROM opportunities o
      LEFT JOIN synthetic_org_mappings team ON team.opportunity_id = o.id AND team.field = 'team_id'
      LEFT JOIN synthetic_org_mappings prime ON prime.opportunity_id = o.id AND prime.field = 'prime_se_id'
      WHERE o.id = ?
    `)
      .get(opportunityId);
    if (!row) throw new Error("missing_crm_opportunity");
    const existing = target(id);
    if (existing) {
      if (existing.opportunityId !== opportunityId || existing.type !== type)
        throw new Error("discovery_identity_conflict");
      return id;
    }
    const assignmentOrigin = row.verifiedOwner
      ? "verified"
      : row.ownerId || row.teamId
        ? "synthetic"
        : null;
    db.prepare(`
      INSERT INTO povs(id, opportunity_id, name, type, team_id, prime_se_id, assignment_origin, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      opportunityId,
      `${row.name} · ${type === "labs" ? "Labs access" : "Eval Instance request"}`,
      type,
      row.teamId,
      row.ownerId,
      assignmentOrigin,
      at,
      at,
    );
    db.prepare(
      "INSERT INTO pov_products(pov_id, product_id) VALUES (?, 'moveworks')",
    ).run(id);
    audit(record.key, id, "pov_discovered", null, {
      povId: id,
      lifecycle: "planned",
      teamId: row.teamId,
      primeSeId: row.ownerId,
      assignmentOrigin,
    });
    return id;
  }

  function saveEnvironment(record: Environment) {
    const id = record.key.externalId;
    store.save(record, at);
    if (record.kind === "eval_request") {
      db.prepare(`
        INSERT INTO eval_requests(external_id, status, requested_on, applicable_platforms_json) VALUES (?, ?, ?, ?)
        ON CONFLICT(external_id) DO UPDATE SET status = excluded.status, requested_on = excluded.requested_on,
          applicable_platforms_json = excluded.applicable_platforms_json
      `).run(
        id,
        record.status,
        record.requestedOn ?? null,
        JSON.stringify(record.applicablePlatforms),
      );
    } else {
      db.prepare(`
        INSERT INTO labs_grants(external_id, sandbox_reference, status, granted_on, ends_on) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(external_id) DO UPDATE SET sandbox_reference = excluded.sandbox_reference,
          status = excluded.status, granted_on = excluded.granted_on, ends_on = excluded.ends_on
      `).run(
        id,
        record.sandboxReference ?? null,
        record.status,
        record.grantedOn ?? null,
        record.endsOn ?? null,
      );
    }
  }

  function environment(record: Environment): Result {
    const existing = linked(record.key);
    const match = relationship(record.relationship);
    if (typeof match === "string" || !match.stable) {
      const hasRef =
        record.relationship.accountId !== undefined ||
        record.relationship.opportunityId !== undefined;
      return flag(
        record,
        hasRef ? "conflicting" : "unmatched",
        typeof match === "string"
          ? match
          : "Stable CRM references are required to match an environment.",
        existing?.opportunityId,
        existing?.povId,
      );
    }
    const previous = store.read(record.key);
    const priorMatch =
      previous && "relationship" in previous
        ? relationship(previous.relationship)
        : undefined;
    if (
      (existing && existing.opportunityId !== match.opportunityId) ||
      (priorMatch &&
        typeof priorMatch !== "string" &&
        priorMatch.opportunityId !== match.opportunityId)
    ) {
      return flag(
        record,
        "conflicting",
        "The environment differs from its accepted CRM opportunity.",
        existing?.opportunityId,
        existing?.povId,
      );
    }
    const type = record.kind === "eval_request" ? "traditional" : "labs";
    const local = decision(record.key);
    const localLink = local?.disposition === "link";
    const planLink = record.planKey && linked(record.planKey);
    const explicit = record.canonicalPovId ?? planLink?.povId;
    const current = existing?.povId;
    const preferred = current ?? explicit;
    const selected = preferred ? target(preferred) : undefined;
    if (
      !localLink &&
      ((planLink && planLink.opportunityId !== match.opportunityId) ||
        (record.canonicalPovId &&
          planLink?.povId &&
          record.canonicalPovId !== planLink.povId) ||
        (current && explicit && current !== explicit))
    ) {
      return flag(
        record,
        "conflicting",
        "The environment's explicit references disagree with the accepted mapping.",
        match.opportunityId,
        current,
      );
    }
    const suppressed =
      local?.disposition === "unlink" || local?.disposition === "dismiss";
    if (
      !suppressed &&
      preferred &&
      (!selected ||
        selected.type !== type ||
        selected.opportunityId !== match.opportunityId ||
        (!current &&
          (selected.lifecycle === "closed" ||
            (record.ownerId !== undefined &&
              record.ownerId !== selected.ownerId))))
    ) {
      return flag(
        record,
        "conflicting",
        "The environment identifies an incompatible POV.",
        match.opportunityId,
        current,
      );
    }
    saveEnvironment(record);
    if (suppressed || selected) {
      if (!suppressed && selected)
        link(record.key, match.opportunityId, selected.id);
      return "matched";
    }
    const candidates = db
      .prepare(`
      SELECT p.id FROM povs p WHERE p.opportunity_id = ? AND p.type = ? AND p.lifecycle <> 'closed'
        AND (? IS NULL OR p.prime_se_id = ?)
        AND (? = 0 OR NOT EXISTS (SELECT 1 FROM environment_links l WHERE l.pov_id = p.id AND l.source_system = ?))
      ORDER BY p.id
    `)
      .all(
        match.opportunityId,
        type,
        record.ownerId ?? null,
        record.ownerId ?? null,
        Number(record.evidenceOfNewEngagement === true),
        record.key.source,
      );
    if (candidates.length > 1) {
      return flag(
        record,
        "conflicting",
        "Multiple eligible POVs exist. Select the intended engagement.",
        match.opportunityId,
        null,
        "ambiguous",
      );
    }
    const povId = candidates[0]
      ? String(candidates[0].id)
      : record.evidenceOfNewEngagement && record.ownerId === undefined
        ? discover(record, match.opportunityId, type)
        : null;
    if (povId === null) {
      return flag(
        record,
        "unmatched",
        "No eligible POV or evidence of a distinct new engagement was found.",
        match.opportunityId,
      );
    }
    link(record.key, match.opportunityId, povId);
    return "matched";
  }

  function member(
    record: EvalInstance,
    conflictingRequests: ReadonlySet<string>,
  ): Result {
    const request = store.read(record.requestKey);
    const existing = store.read(record.key);
    const requestLink = linked(record.requestKey);
    const opportunityId = requestLink?.opportunityId;
    const povId = requestLink?.povId;
    if (request?.kind !== "eval_request")
      return flag(
        record,
        "unmatched",
        "The parent Eval Instance request has not been accepted.",
      );
    const match = relationship(record.relationship);
    const parentMatch = relationship(request.relationship);
    if (
      conflictingRequests.has(request.key.externalId) ||
      typeof match === "string" ||
      !match.stable ||
      typeof parentMatch === "string" ||
      match.opportunityId !== parentMatch.opportunityId ||
      !request.applicablePlatforms.includes(record.platform) ||
      (record.canonicalPovId &&
        record.canonicalPovId !== (request.canonicalPovId ?? povId)) ||
      (record.planKey &&
        linked(record.planKey)?.povId &&
        linked(record.planKey)?.povId !== (request.canonicalPovId ?? povId)) ||
      (existing?.kind === "eval_instance" &&
        (existing.requestKey.externalId !== request.key.externalId ||
          existing.platform !== record.platform))
    ) {
      const accepted =
        existing?.kind === "eval_instance"
          ? linked(existing.requestKey)
          : requestLink;
      return flag(
        record,
        "conflicting",
        "The Eval Instance membership, platform or explicit context conflicts with its request.",
        accepted?.opportunityId,
        accepted?.povId,
      );
    }
    const changed = store.save(record, at);
    db.prepare(`
      INSERT INTO eval_instances(external_id, request_id, platform, status, provisioned_on, retired_on)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(external_id) DO UPDATE SET status = excluded.status,
        provisioned_on = excluded.provisioned_on, retired_on = excluded.retired_on
    `).run(
      record.key.externalId,
      request.key.externalId,
      record.platform,
      record.status,
      record.provisionedOn ?? null,
      record.retiredOn ?? null,
    );
    if (changed && povId)
      audit(
        record.key,
        povId,
        "eval_instance_accepted",
        existing?.kind === "eval_instance" ? { status: existing.status } : null,
        { requestId: request.key.externalId, status: record.status },
      );
    return povId ||
      decision(request.key)?.disposition === "unlink" ||
      decision(request.key)?.disposition === "dismiss"
      ? "matched"
      : flag(
          record,
          "unmatched",
          "The parent Eval Instance request has not been linked to a POV.",
          opportunityId,
        );
  }

  function accept(records: readonly SourceRecord[]) {
    const counts: SourceCounts = {
      processed: records.length,
      matched: 0,
      added: 0,
      unmatched: 0,
      conflicting: 0,
    };
    const conflictingRequests = new Set<string>();
    const order = {
      account: 0,
      opportunity: 1,
      plan: 2,
      eval_request: 3,
      eval_instance: 4,
      labs_grant: 5,
    };
    for (const input of [...records].sort(
      (a, b) => order[a.kind] - order[b.kind],
    )) {
      const previous = store.read(input.key);
      if (previous && previous.kind !== input.kind) {
        counts[
          flag(
            input,
            "conflicting",
            "This source ID already belongs to a different record type.",
          )
        ]++;
        continue;
      }
      // Omitted fields retain their accepted value; explicit null remains an authoritative clear.
      const record = { ...previous, ...input } as SourceRecord;
      const result =
        record.kind === "account" || record.kind === "opportunity"
          ? crm(record)
          : record.kind === "plan"
            ? plan(record)
            : record.kind === "eval_instance"
              ? member(record, conflictingRequests)
              : environment(record);
      if (!previous && store.read(record.key)) counts.added++;
      counts[result]++;
      if (result === "matched") store.clearIssues(record.key, at);
      if (record.kind === "eval_request" && result === "conflicting")
        conflictingRequests.add(record.key.externalId);
    }
    return counts;
  }

  return { accept, audit, decision, linked, link, relationship, target };
}
