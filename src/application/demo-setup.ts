import type { DatabaseSync } from "node:sqlite";
import type { Actor } from "../authorization/policy.ts";
import type { ClosureOutcome } from "../contracts/pov.ts";
import type { ReportMetricId } from "../contracts/reporting.ts";
import type { LabsGrant } from "../contracts/sources.ts";
import { openDatabase } from "../db/database.ts";
import { databaseSchemaVersion } from "../db/migrations.ts";
import {
  demoSetupStore,
  type DemoSetupMarker,
} from "../db/demo-setup-store.ts";
import { fixturePersonaDirectory } from "../db/fixture-seed.ts";
import { registryStore } from "../db/registry-store.ts";
import { reportingStore } from "../db/reporting-store.ts";
import { demoSetupVersion, matchesDemoBuild } from "../demo/version.ts";
import { isCalendarDate } from "../domain/reporting-cohorts.ts";
import { evaluatePovHealth } from "../domain/registry-health.ts";
import {
  createFixtureSourceAdapters,
  FIXTURE_KEYS,
} from "../sources/fixtures.ts";
import { createRegistry } from "./registry.ts";
import { createReporting } from "./reporting.ts";
import {
  createWorkspaceSources,
  initializeSourceWorkspace,
} from "./workspace-sources.ts";

export class DemoSetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DemoSetupError";
  }
}

export const compactDemoPovIds = {
  healthy: FIXTURE_KEYS.plannedPov,
  won: "discovered:labs:fixture-grant-kite-a",
  atRisk: "discovered:labs:fixture-grant-kite-b",
  crmLostWin: "discovered:labs:compact-demo-orbit-grant-v1",
  pending: "compact-demo:lantern-technical-win-v1",
  technicalLoss: "compact-demo:lantern-technical-loss-v1",
} as const;

type Options = {
  sourceMode: string;
  consent: boolean;
  build: unknown;
  now?: string;
};
const sorted = (values: readonly string[]) => [...values].sort();

function marker(value: unknown): value is DemoSetupMarker {
  if (!value || typeof value !== "object") return false;
  const fields = value as Record<string, unknown>;
  return (
    fields.version === demoSetupVersion &&
    typeof fields.snapshot === "string" &&
    typeof fields.preparedOn === "string" &&
    isCalendarDate(fields.preparedOn)
  );
}
function shift(on: string, days: number) {
  const date = new Date(on);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function baselineSnapshot() {
  const reference = openDatabase(":memory:", "offline");
  try {
    await initializeSourceWorkspace(reference);
    return demoSetupStore(reference).snapshot();
  } finally {
    reference.close();
  }
}

function summarize(database: DatabaseSync, actor: Actor, on: string) {
  const store = registryStore(database);
  const reporting = createReporting(reportingStore(database), () => {
    const rules = store.riskRules();
    return (id) => {
      const input = store.healthInputs(id);
      const health = input && evaluatePovHealth(input, on, rules).health;
      return {
        atRisk:
          health && health !== "not_assessed" ? health === "at_risk" : null,
        reconciliation: input?.reconciliation ?? null,
        complete: input
          ? input.registryComplete && input.reconciliation === "complete"
          : null,
      };
    };
  });
  const report = reporting.query(actor, { filters: {}, group: "geo" });
  if (!report) throw new DemoSetupError("Demo reporting is unavailable.");
  const expected: Partial<Record<ReportMetricId, number>> = {
    active: 2,
    closures: 4,
    technical_win: 3,
    technical_loss: 1,
    technical_rate: 0.75,
    commercial: 3,
    conversion: 0.5,
    pending: 1,
    won: 1,
    lost: 1,
    at_risk: 0.5,
    effort: 840,
    active_value: 20_000_000,
    won_value: 8_250_000,
  };
  for (const [id, value] of Object.entries(expected)) {
    if (report.metrics.find((metric) => metric.id === id)?.value !== value)
      throw new DemoSetupError(
        "Demo cohort validation failed: " +
          id +
          ". No automatic reset was performed.",
      );
  }
  const expectedIds: Partial<Record<ReportMetricId, readonly string[]>> = {
    technical_rate: [
      compactDemoPovIds.won,
      compactDemoPovIds.crmLostWin,
      compactDemoPovIds.pending,
      compactDemoPovIds.technicalLoss,
    ],
    conversion: [
      FIXTURE_KEYS.opportunities.won,
      FIXTURE_KEYS.opportunities.lost,
    ],
    pending: [FIXTURE_KEYS.opportunities.planned],
    active: [compactDemoPovIds.healthy, compactDemoPovIds.atRisk],
  };
  const cohorts: Partial<Record<ReportMetricId, string[]>> = {};
  for (const [id, ids] of Object.entries(expectedIds)) {
    const metric = id as ReportMetricId;
    const drill = reporting.query(actor, {
      filters: {},
      group: "geo",
      metric,
    })?.drilldown;
    const actual = sorted(drill?.rows.map((row) => row.id) ?? []);
    if (JSON.stringify(actual) !== JSON.stringify(sorted(ids)))
      throw new DemoSetupError(`Demo drill-down validation failed: ${id}`);
    cohorts[metric] = actual;
  }
  return {
    metrics: report.metrics.filter((metric) =>
      Object.hasOwn(expected, metric.id),
    ),
    cohorts,
    effortEntryIds: store
      .effort()
      .map((entry) => entry.id)
      .sort(),
  };
}

export async function setupCompactDemo(
  database: DatabaseSync,
  options: Options,
) {
  if (options.sourceMode !== "offline")
    throw new DemoSetupError("Demo setup is Offline-only.");
  if (options.consent !== true)
    throw new DemoSetupError(
      "Explicit disposable workspace consent is required.",
    );
  if (!matchesDemoBuild(options.build))
    throw new DemoSetupError(
      "Demo setup build version is unavailable or incompatible.",
    );
  const now = options.now ?? new Date().toISOString();
  if (!isCalendarDate(now.slice(0, 10)) || new Date(now).toISOString() !== now)
    throw new DemoSetupError("A valid UTC setup timestamp is required.");
  const on = now.slice(0, 10);
  const guard = demoSetupStore(database);
  let mode: ReturnType<typeof guard.mode>;
  try {
    mode = guard.mode();
  } catch {
    throw new DemoSetupError(
      "The target is not an initialized Offline workspace.",
    );
  }
  if (
    mode.source !== "offline" ||
    mode.workspace !== "offline" ||
    mode.schema !== databaseSchemaVersion
  )
    throw new DemoSetupError(
      "The database mode or schema does not match this Offline build.",
    );
  const snapshot = guard.snapshot();
  const previous = guard.marker();
  const baseline = await baselineSnapshot();
  const atBaseline = snapshot === baseline;
  if (!atBaseline && (!marker(previous) || previous.snapshot !== snapshot))
    throw new DemoSetupError(
      "Workspace is neither the fixed baseline nor this setup's unchanged prior run. Review it; only a separately confirmed admin reset may discard edits.",
    );
  if (
    !atBaseline &&
    marker(previous) &&
    (previous.preparedOn <= shift(on, -7) || previous.preparedOn > on)
  )
    throw new DemoSetupError(
      "Demo live dates have aged or the clock moved backward. Perform a separately confirmed admin reset before refreshing setup.",
    );

  const directory = fixturePersonaDirectory(database);
  const actor = (id: string): Actor => {
    const selected = directory.find(id)?.actor;
    if (!selected)
      throw new DemoSetupError("Required fictional persona is unavailable.");
    return selected;
  };
  const admin = actor("fixture-admin");
  const riley = actor("fixture-se");
  const executive = actor("fixture-executive");
  if (!atBaseline && marker(previous)) {
    return {
      version: demoSetupVersion,
      preparedOn: previous.preparedOn,
      status: "unchanged",
      ...summarize(database, executive, on),
    };
  }

  const store = registryStore(database);
  let nextId: string | undefined;
  const registry = createRegistry(store, {
    sourceMode: "offline",
    now: () => now,
    nextPovId: () => {
      if (!nextId) throw new DemoSetupError("Missing compact demo identity.");
      return nextId;
    },
  });
  const stock = createWorkspaceSources(
    database,
    { sourceMode: "offline" },
    { now: () => now },
  );
  const sync = async (
    api: typeof stock,
    source: "purple_crm" | "purple_pages" | "eval_instances" | "labs",
    action: "sync" | "advance" = "sync",
  ) => {
    const result = await api.sync(admin, source, action);
    if (
      result.sources.find((item) => item.source === source)?.attempt?.status !==
      "succeeded"
    )
      throw new DemoSetupError(
        "A fixture source could not be accepted. No automatic reset was performed.",
      );
  };
  await sync(stock, "purple_crm");
  await sync(stock, "purple_pages");
  for (let stage = 0; stage < 3; stage++)
    await sync(stock, "eval_instances", "advance");
  const crm = await createFixtureSourceAdapters().crm.pull();
  const opportunity = crm.records.find(
    (record) =>
      record.kind === "opportunity" &&
      record.key.externalId === FIXTURE_KEYS.opportunities.lost,
  );
  if (opportunity?.kind !== "opportunity")
    throw new DemoSetupError("Accepted Orbit CRM fixture is unavailable.");
  const account = crm.records.find(
    (record) =>
      record.kind === "account" &&
      record.key.externalId === opportunity.accountId,
  );
  if (account?.kind !== "account")
    throw new DemoSetupError(
      "Accepted Orbit account membership is unavailable.",
    );
  const grant: LabsGrant = {
    kind: "labs_grant",
    key: { source: "labs", externalId: "compact-demo-orbit-grant-v1" },
    provenance: "fixture",
    revision: demoSetupVersion,
    relationship: {
      accountId: account.key.externalId,
      opportunityId: opportunity.key.externalId,
      accountName: account.name,
      opportunityName: opportunity.name,
    },
    sandboxReference: "COMPACT DEMO ONLY - fictional Orbit access",
    status: "granted",
    grantedOn: "2026-05-25",
    evidenceOfNewEngagement: true,
  };
  const demoSources = createWorkspaceSources(
    database,
    { sourceMode: "offline" },
    {
      now: () => now,
      adapters: {
        labs: {
          source: "labs",
          async pull() {
            const original =
              await createFixtureSourceAdapters("replacement").labs.pull();
            // Offline uses fixture provenance; the version and sandbox label distinguish this opt-in synthetic grant.
            return { records: [...original.records, grant] };
          },
        },
      },
    },
  );
  await sync(demoSources, "labs");
  for (const [id, name] of [
    [
      compactDemoPovIds.pending,
      "Compact demo · Dispatch Technical Win (CRM pending)",
    ],
    [compactDemoPovIds.technicalLoss, "Compact demo · Dispatch Technical Loss"],
  ]) {
    nextId = id;
    registry.register(riley, {
      opportunityId: FIXTURE_KEYS.opportunities.planned,
      name,
      type: "traditional",
    });
  }
  const specs: {
    id: string;
    name: string;
    start: string;
    target: string;
    outcome: ClosureOutcome | null;
    minutes: number;
  }[] = [
    {
      id: compactDemoPovIds.healthy,
      name: "Compact demo · Dispatch healthy active",
      start: shift(on, -2),
      target: shift(on, 21),
      outcome: null,
      minutes: 120,
    },
    {
      id: compactDemoPovIds.atRisk,
      name: "Compact demo · Observatory active at risk",
      start: shift(on, -2),
      target: shift(on, 21),
      outcome: null,
      minutes: 90,
    },
    {
      id: compactDemoPovIds.won,
      name: "Compact demo · Observatory Technical Win (CRM won)",
      start: "2026-06-12",
      target: "2026-06-16",
      outcome: "technical_win",
      minutes: 240,
    },
    {
      id: compactDemoPovIds.crmLostWin,
      name: "Compact demo · Mill Technical Win (CRM lost)",
      start: "2026-05-25",
      target: "2026-06-01",
      outcome: "technical_win",
      minutes: 180,
    },
    {
      id: compactDemoPovIds.pending,
      name: "Compact demo · Dispatch Technical Win (CRM pending)",
      start: "2026-06-01",
      target: "2026-06-12",
      outcome: "technical_win",
      minutes: 150,
    },
    {
      id: compactDemoPovIds.technicalLoss,
      name: "Compact demo · Dispatch Technical Loss",
      start: "2026-06-01",
      target: "2026-06-13",
      outcome: "technical_loss",
      minutes: 60,
    },
  ];
  for (const { id, name, start, target, outcome, minutes } of specs) {
    registry.assign(admin, id, riley.id, "fixture-team-dispatch");
    registry.editExecution(riley, id, {
      name,
      lifecycle: "active",
      actualStartOn: start,
      plannedStartOn: start,
      targetCompletionOn: target,
      scope:
        "Compact demo only. Fictional evaluation; CRM source facts remain unchanged.",
      risks:
        id === compactDemoPovIds.atRisk
          ? "Customer test schedule needs a recovery plan."
          : null,
      nextSteps: outcome
        ? "Recorded evaluation completed."
        : "Review the fictional routing results at the next check-in.",
      productIds: ["moveworks"],
      criteria: [
        {
          text: "Route fictional support questions correctly",
          target: "9 of 10",
          mandatory: true,
          result:
            outcome === "technical_loss"
              ? "6 of 10"
              : outcome
                ? "10 of 10"
                : "Evaluation in progress",
          evidence: "Compact demo: fictional scenario review.",
        },
      ],
    });
    if (id === compactDemoPovIds.atRisk)
      registry.risk(
        riley,
        id,
        "Compact demo: customer test schedule needs a recovery plan.",
      );
    registry.effort(riley, id, { workDate: outcome ? target : on, minutes });
    if (outcome)
      registry.close(riley, id, {
        outcome,
        completedOn: target,
        rationale: "Compact demo: recorded fictional evaluation results.",
        evidence:
          outcome === "technical_win"
            ? {
                acknowledgmentStatus: "pending",
                acknowledgmentEvidence: null,
                supportingNotes:
                  "Compact demo only. Technical result does not change the authoritative CRM outcome.",
                objections: "No additional fictional objections recorded.",
                commercialNextSteps:
                  "Review the existing CRM outcome; do not infer a commercial win.",
              }
            : null,
      });
  }
  const result = summarize(database, executive, on);
  guard.save({
    version: demoSetupVersion,
    preparedOn: on,
    snapshot: guard.snapshot(),
  });
  return {
    version: demoSetupVersion,
    preparedOn: on,
    status: "prepared",
    ...result,
  };
}
