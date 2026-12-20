import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Actor } from "../authorization/policy.ts";
import { writeTransaction } from "../db/transactions.ts";
import { databaseSchemaVersion } from "../db/migrations.ts";

export class HybridSetupError extends Error {}

export type HybridMappingSet = {
  version: 1;
  id: string;
  approval: {
    status: "approved";
    approvedBy: string;
    approvedOn: string;
    proposal: string;
    proposalVersion: number;
  };
  rows: {
    accountId: string;
    accountName: string;
    opportunityId: string;
    opportunityName: string;
    teamId: string;
    primeSeId: string;
  }[];
};

export const mappingMetadataKey = "approved_hybrid_mappings";
export const populationMetadataKey = "hybrid_walkthrough_setup";
const prefix = "approved-hybrid:";
const nonempty = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0 && v.length <= 1000;

export function parseHybridMappings(value: unknown): HybridMappingSet {
  const set = value as HybridMappingSet | null;
  if (
    set?.version !== 1 ||
    !nonempty(set.id) ||
    set.approval?.status !== "approved" ||
    !nonempty(set.approval.approvedBy) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(set.approval.approvedOn ?? "") ||
    !nonempty(set.approval.proposal) ||
    !Number.isSafeInteger(set.approval.proposalVersion) ||
    set.approval.proposalVersion < 1 ||
    !Array.isArray(set.rows) ||
    set.rows.length === 0 ||
    set.rows.length > 10000
  )
    throw new HybridSetupError(
      "An explicitly approved, versioned mapping set is required.",
    );
  const ids = new Set<string>();
  for (const row of set.rows) {
    if (
      !row ||
      ![
        row.accountId,
        row.accountName,
        row.opportunityId,
        row.opportunityName,
        row.teamId,
        row.primeSeId,
      ].every(nonempty) ||
      ids.has(row.opportunityId)
    )
      throw new HybridSetupError(
        "Mapping rows must be complete and opportunity IDs unique.",
      );
    ids.add(row.opportunityId);
  }
  return set;
}

export function mappingDigest(set: HybridMappingSet): string {
  return createHash("sha256").update(JSON.stringify(set)).digest("hex");
}

export function requireHybridWorkspace(db: DatabaseSync, mode: string): void {
  const source = db
    .prepare("SELECT value FROM app_metadata WHERE key='source_mode'")
    .get()?.value;
  const workspace = db
    .prepare("SELECT source_mode FROM workspace_state WHERE id=1")
    .get()?.source_mode;
  const schema = db.prepare("PRAGMA user_version").get()?.user_version;
  if (
    mode !== "hybrid" ||
    source !== "hybrid" ||
    workspace !== "hybrid" ||
    schema !== databaseSchemaVersion
  )
    throw new HybridSetupError(
      "An initialized Hybrid workspace with a compatible schema is required. Offline is refused.",
    );
}

export function requireHybridAdministrator(
  db: DatabaseSync,
  actor: Actor,
): void {
  if (
    actor.role !== "admin" ||
    db.prepare("SELECT role FROM people WHERE id=?").get(actor.id)?.role !==
      "admin"
  )
    throw new HybridSetupError(
      "Only an existing administrator may run Hybrid setup.",
    );
}

export function storedHybridMappings(
  db: DatabaseSync,
): HybridMappingSet | undefined {
  const saved = db
    .prepare("SELECT value FROM app_metadata WHERE key=?")
    .get(mappingMetadataKey);
  if (!saved) return undefined;
  try {
    return parseHybridMappings(JSON.parse(String(saved.value)).set);
  } catch {
    throw new HybridSetupError(
      "Saved mapping approval is invalid; no reset or replacement was performed.",
    );
  }
}

export function validateHybridMappings(
  db: DatabaseSync,
  value: unknown,
): HybridMappingSet {
  const set = parseHybridMappings(value);
  for (const row of set.rows) {
    const membership = db
      .prepare(`
      SELECT 1 FROM opportunities o JOIN accounts a ON a.id=o.account_id
      JOIN source_records os ON os.source_system='purple_crm' AND os.external_id=o.id
        AND os.kind='opportunity' AND os.provenance='live'
      JOIN source_records ac ON ac.source_system='purple_crm' AND ac.external_id=a.id
        AND ac.kind='account' AND ac.provenance='live'
      WHERE o.id=? AND a.id=? AND json_extract(os.facts_json,'$.accountId')=a.id
    `)
      .get(row.opportunityId, row.accountId);
    const person = db
      .prepare(`
      SELECT 1 FROM people p JOIN teams t ON t.id=p.team_id
      WHERE p.id=? AND p.role='se' AND t.id=?
    `)
      .get(row.primeSeId, row.teamId);
    if (!membership || !person)
      throw new HybridSetupError(
        "Every mapping must reference an accepted live CRM account/opportunity pair and an existing SE on its existing team.",
      );
    const conflict = db
      .prepare(`
      SELECT id FROM synthetic_org_mappings WHERE opportunity_id=?
        AND field IN ('prime_se_id','team_id') AND substr(id,1,?)<>?
    `)
      .get(row.opportunityId, prefix.length, prefix);
    if (conflict)
      throw new HybridSetupError(
        "An unrelated staffing mapping already exists; no mappings were replaced.",
      );
  }
  return set;
}

// Reset already owns the transaction; reapplication must commit or roll back with it.
export function applyHybridMappingsInTransaction(
  db: DatabaseSync,
  value: unknown,
): number {
  if (!db.isTransaction)
    throw new HybridSetupError(
      "Mapping application requires an active write transaction.",
    );
  const set = validateHybridMappings(db, value);
  let changed = 0;
  for (const row of set.rows) {
    for (const field of ["team_id", "prime_se_id"] as const) {
      const provenance = `Synthetic staffing, not Purple CRM. ${set.id}; approved by ${set.approval.approvedBy} on ${set.approval.approvedOn}; ${set.approval.proposal} version ${set.approval.proposalVersion}.`;
      changed += Number(
        db
          .prepare(`
        INSERT INTO synthetic_org_mappings(id,opportunity_id,field,person_id,team_id,provenance)
        VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
          person_id=excluded.person_id,team_id=excluded.team_id,provenance=excluded.provenance
        WHERE person_id IS NOT excluded.person_id OR team_id IS NOT excluded.team_id
          OR provenance<>excluded.provenance
      `)
          .run(
            `${prefix}${row.opportunityId}:${field}`,
            row.opportunityId,
            field,
            field === "prime_se_id" ? row.primeSeId : null,
            field === "team_id" ? row.teamId : null,
            provenance,
          ).changes,
      );
    }
  }
  return changed;
}

export function importHybridMappings(
  db: DatabaseSync,
  actor: Actor,
  value: unknown,
  options: { sourceMode: string; consent: boolean; now?: string },
) {
  const transact = db.isTransaction
    ? <T>(work: () => T): T => work()
    : <T>(work: () => T): T => writeTransaction(db, work);
  return transact(() => {
    requireHybridWorkspace(db, options.sourceMode);
    requireHybridAdministrator(db, actor);
    if (!options.consent)
      throw new HybridSetupError(
        "Explicit mapping import consent is required.",
      );
    const set = validateHybridMappings(db, value);
    const prior = storedHybridMappings(db);
    if (prior && mappingDigest(prior) !== mappingDigest(set))
      throw new HybridSetupError(
        "A different approved set is installed. Review a separate migration; replacement is refused.",
      );
    const changed = applyHybridMappingsInTransaction(db, set);
    if (!prior)
      db.prepare("INSERT INTO app_metadata(key,value) VALUES(?,?)").run(
        mappingMetadataKey,
        JSON.stringify({
          set,
          importedBy: actor.id,
          importedAt: options.now ?? new Date().toISOString(),
        }),
      );
    return {
      status: changed ? "imported" : "unchanged",
      opportunities: set.rows.length,
      mappings: set.rows.length * 2,
    };
  });
}
