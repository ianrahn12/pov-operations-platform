import type { DatabaseSync } from "node:sqlite";
import type { ReconciliationStatus } from "../contracts/pov.ts";

import type { requiredSourceLabels } from "../contracts/source-workspace.ts";

type Requirement = keyof typeof requiredSourceLabels;

export function classifyReconciliation(
  complete: boolean,
  issues: readonly { kind: string }[],
): ReconciliationStatus {
  if (issues.some(({ kind }) => kind === "conflicting" || kind === "ambiguous"))
    return "conflict";
  if (issues.some(({ kind }) => kind === "unmatched")) return "unmatched";
  return complete && issues.length === 0 ? "complete" : "incomplete";
}

export function readPovSourceRequirements(
  database: DatabaseSync,
  povId: string,
) {
  const pov = database
    .prepare(
      "SELECT type, lifecycle, actual_start_on AS startedOn FROM povs WHERE id = ?",
    )
    .get(povId);
  if (!pov) return undefined;
  const missing: Requirement[] = [];
  const started =
    pov.lifecycle === "active" ||
    pov.lifecycle === "on_hold" ||
    (pov.lifecycle === "closed" && pov.startedOn !== null);
  if (!started) return { missing, complete: true };

  const counts = database
    .prepare(`
    SELECT EXISTS (SELECT 1 FROM plan_links WHERE pov_id = ?) AS hasPlan,
           EXISTS (SELECT 1 FROM success_criteria WHERE pov_id = ? AND trim(text) <> '') AS hasCriteria,
           EXISTS (SELECT 1 FROM environment_links WHERE pov_id = ? AND source_system = 'labs') AS hasGrant
  `)
    .get(povId, povId, povId);
  if (!counts?.hasPlan) missing.push("plan");
  if (!counts?.hasCriteria) missing.push("criteria");
  if (pov.type === "labs") {
    if (!counts?.hasGrant) missing.push("labs");
  } else {
    const requests = database
      .prepare(`
      SELECT r.external_id AS id, r.applicable_platforms_json AS platforms
      FROM environment_links l JOIN eval_requests r ON r.external_id = l.external_id
      WHERE l.pov_id = ? AND l.source_system = 'eval_instances'
    `)
      .all(povId);
    const byRequest = database.prepare(`
      SELECT platform FROM eval_instances WHERE request_id = ? AND retired_on IS NULL AND status <> 'retired'
    `);
    for (const platform of ["servicenow", "moveworks"] as const) {
      if (
        !requests.length ||
        requests.some(
          ({ id, platforms }) =>
            (JSON.parse(String(platforms)) as string[]).includes(platform) &&
            !byRequest.all(id).some((row) => row.platform === platform),
        )
      )
        missing.push(platform);
    }
  }
  return { missing, complete: missing.length === 0 };
}
