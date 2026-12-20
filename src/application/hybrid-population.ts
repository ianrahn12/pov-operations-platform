import type { DatabaseSync } from "node:sqlite";
import type { Actor } from "../authorization/policy.ts";
import { demoSetupStore } from "../db/demo-setup-store.ts";
import { registryStore } from "../db/registry-store.ts";
import { writeTransaction } from "../db/transactions.ts";
import {
  HybridSetupError,
  mappingDigest,
  populationMetadataKey,
  requireHybridAdministrator,
  requireHybridWorkspace,
  storedHybridMappings,
  validateHybridMappings,
} from "./hybrid-mappings.ts";
import { createRegistry } from "./registry.ts";

export const hybridPopulationVersion = "hybrid-walkthrough-v1";
const label = "Synthetic walkthrough";
function shift(on: string, days: number): string {
  const date = new Date(`${on}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function populateHybridWorkspace(
  db: DatabaseSync,
  admin: Actor,
  options: { sourceMode: string; consent: boolean; now?: string },
) {
  return writeTransaction(db, () => {
    requireHybridWorkspace(db, options.sourceMode);
    requireHybridAdministrator(db, admin);
    if (!options.consent)
      throw new HybridSetupError(
        "Explicit synthetic walkthrough population consent is required.",
      );
    const now = options.now ?? new Date().toISOString();
    if (
      !/^\d{4}-\d{2}-\d{2}T/.test(now) ||
      !Number.isFinite(Date.parse(now)) ||
      new Date(now).toISOString() !== now
    )
      throw new HybridSetupError(
        "A valid UTC population timestamp is required.",
      );
    const on = now.slice(0, 10);
    const set = storedHybridMappings(db);
    if (!set)
      throw new HybridSetupError(
        "Import the approved staffing mappings first.",
      );
    validateHybridMappings(db, set);
    const snapshot = () => demoSetupStore(db).snapshot();
    const saved = db
      .prepare("SELECT value FROM app_metadata WHERE key=?")
      .get(populationMetadataKey);
    if (saved) {
      let previous: {
        version: string;
        digest: string;
        snapshot: string;
        preparedOn: string;
      };
      try {
        previous = JSON.parse(String(saved.value));
      } catch {
        throw new HybridSetupError(
          "Invalid population marker. No workspace edits were made.",
        );
      }
      if (
        previous.version !== hybridPopulationVersion ||
        previous.digest !== mappingDigest(set) ||
        previous.snapshot !== snapshot() ||
        previous.preparedOn > on ||
        previous.preparedOn <= shift(on, -7)
      )
        throw new HybridSetupError(
          "The walkthrough changed or its dates aged. No edits were overwritten. Review before a separately confirmed reset.",
        );
      return {
        status: "unchanged",
        opportunities: set.rows.length,
        preparedOn: previous.preparedOn,
      };
    }
    const unstaffedDiscovery = db
      .prepare(
        "SELECT 1 FROM povs WHERE id LIKE 'discovered:%' AND (team_id IS NULL OR prime_se_id IS NULL) LIMIT 1",
      )
      .get();
    if (unstaffedDiscovery)
      throw new HybridSetupError(
        "An earlier discovery is unstaffed. Mapping import does not change existing POV assignments. Review staffing or a separately confirmed reset before population.",
      );
    const edited = db
      .prepare(`
      SELECT 1 FROM povs p WHERE lifecycle<>'planned' OR assignment_origin='local'
        OR name LIKE 'Synthetic walkthrough%'
        OR actual_start_on IS NOT NULL OR scope IS NOT NULL
        OR EXISTS(SELECT 1 FROM pov_effort e WHERE e.pov_id=p.id)
        OR EXISTS(SELECT 1 FROM pov_contributors c WHERE c.pov_id=p.id)
        OR EXISTS(SELECT 1 FROM activity_events a WHERE a.pov_id=p.id
          AND a.kind IN ('pov_registered','staffing_changed','execution_changed','risk_changed','effort_saved','pov_closed'))
      LIMIT 1
    `)
      .get();
    if (edited)
      throw new HybridSetupError(
        "Population requires an untouched Hybrid registry. Existing local work was not changed.",
      );
    const store = registryStore(db);
    // The maintenance operation owns one outer transaction, including all normal use-case writes.
    const transactional = {
      ...store,
      transact: <T>(write: () => T): T => {
        if (!db.isTransaction)
          throw new HybridSetupError("Population lost its transaction.");
        return write();
      },
    };
    let nextId = "";
    const registry = createRegistry(transactional, {
      sourceMode: "hybrid",
      now: () => now,
      nextPovId: () => nextId,
    });
    const rows = [...set.rows].sort((a, b) =>
      a.opportunityId.localeCompare(b.opportunityId),
    );
    rows.forEach((row, index) => {
      const opportunity = store
        .registrationOpportunities(row.primeSeId)
        .find((item) => item.id === row.opportunityId);
      if (
        !opportunity ||
        opportunity.primeSeId !== row.primeSeId ||
        opportunity.teamId !== row.teamId
      )
        throw new HybridSetupError(
          "Verified staffing differs from the walkthrough. No source or local assignments were overwritten.",
        );
      const actor: Actor = {
        id: row.primeSeId,
        role: "se",
        managedTeamIds: [],
      };
      nextId = `${hybridPopulationVersion}:${row.opportunityId}`;
      const phase = index % 6;
      const name = `${label} · ${row.opportunityName}`;
      registry.register(actor, {
        opportunityId: row.opportunityId,
        name,
        type: index % 2 === 0 ? "traditional" : "labs",
      });
      registry.assign(admin, nextId, row.primeSeId, row.teamId);
      registry.editExecution(actor, nextId, {
        name,
        lifecycle: phase === 3 ? "planned" : phase === 2 ? "on_hold" : "active",
        plannedStartOn: shift(on, -14),
        actualStartOn: phase === 3 ? null : shift(on, -14),
        targetCompletionOn: shift(on, phase === 1 ? -1 : phase >= 4 ? -2 : 7),
        scope: `${label} only. Locally generated execution, not Purple Pages scope or actual customer activity.`,
        nextSteps: `${label}: review the fictional evaluation.`,
        risks: phase === 1 ? `${label}: fictional schedule risk.` : null,
        productIds: ["moveworks"],
        criteria: [
          {
            text: `${label}: fictional request routing`,
            target: "9 of 10",
            mandatory: true,
            result:
              phase === 5
                ? "6 of 10 (synthetic)"
                : phase === 4
                  ? "10 of 10 (synthetic)"
                  : "Not measured",
            evidence: `${label} only; not provider or customer evidence.`,
          },
        ],
      });
      if (phase === 1)
        registry.risk(actor, nextId, `${label}: fictional schedule risk.`);
      registry.effort(actor, nextId, {
        workDate: phase >= 4 ? shift(on, -2) : on,
        minutes: 60 + (index % 3) * 30,
      });
      if (phase >= 4)
        registry.close(actor, nextId, {
          outcome: phase === 4 ? "technical_win" : "technical_loss",
          completedOn: shift(on, -2),
          rationale: `${label}: fictional technical outcome; CRM outcome is unchanged.`,
          evidence:
            phase === 4
              ? {
                  acknowledgmentStatus: "not_recorded",
                  acknowledgmentEvidence: null,
                  supportingNotes: `${label}: no actual customer acknowledgment or evaluation.`,
                  objections: "Not measured in synthetic walkthrough.",
                  commercialNextSteps:
                    "Consult authoritative CRM; do not infer a commercial outcome.",
                }
              : null,
        });
    });
    db.prepare("INSERT INTO app_metadata(key,value) VALUES(?,?)").run(
      populationMetadataKey,
      JSON.stringify({
        version: hybridPopulationVersion,
        digest: mappingDigest(set),
        preparedOn: on,
        preparedBy: admin.id,
        snapshot: snapshot(),
      }),
    );
    return { status: "prepared", opportunities: rows.length, preparedOn: on };
  });
}
