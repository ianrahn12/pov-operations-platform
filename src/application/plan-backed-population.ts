import type { DatabaseSync } from "node:sqlite";
import type { Actor } from "../authorization/policy.ts";
import type { ClosureOutcome, TechnicalWinEvidence } from "../contracts/pov.ts";
import type { ExecutionInput } from "../contracts/registry.ts";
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
const elapsedDays = (from: string, to: string) =>
  (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) /
  86_400_000;
const readableDates = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const readableDate = (on: string) =>
  readableDates.format(new Date(`${on}T00:00:00.000Z`));
const opportunityUseCase = (opportunityName: string) => {
  const useCase = opportunityName.split("|").pop()?.trim() || opportunityName;
  return /^[A-Z][a-z]/.test(useCase)
    ? useCase[0].toLowerCase() + useCase.slice(1)
    : useCase;
};

// Day offsets from the cohort date: planned start, actual start, target and
// completion. Reset replays the stored cohort date, so it reproduces this calendar.
const closedTimeline: Readonly<
  Partial<Record<number, readonly [number, number, number, number]>>
> = {
  4: [-69, -67, -39, -38],
  5: [-90, -89, -55, -53],
  6: [-62, -61, -34, -30],
  7: [-83, -82, -48, -66],
  12: [-55, -54, -20, -18],
  13: [-62, -60, -34, -33],
  14: [-41, -40, -17, -16],
  15: [-48, -47, -13, -25],
  20: [-41, -39, -6, -5],
  21: [-34, -33, -12, -11],
  22: [-27, -26, -4, -3],
};
const openPlannedStart = -10;
// Environments are requested four days before a POV's planned start and are
// provisioned two days later.
const requestLeadDays = 4;
const provisioningDays = 2;

// Closed POVs are registered on their environment request date; open POVs are
// registered on the cohort date. Sync replay derives the same dates from the
// stored registration time, which never changes.
export function planBackedEnvironmentDates(
  registeredAt: string,
  generatedAt: string,
) {
  const on = generatedAt.slice(0, 10);
  const registeredOn = registeredAt.slice(0, 10);
  const requestedOn =
    registeredOn < on
      ? registeredOn
      : shift(on, openPlannedStart - requestLeadDays);
  return { requestedOn, provisionedOn: shift(requestedOn, provisioningDays) };
}

type ClosedPov = {
  account: string;
  useCase: string;
  actualStartOn: string;
  targetCompletionOn: string;
  completedOn: string;
};
type WinStory = {
  rationale: string;
  evidence: Omit<TechnicalWinEvidence, "criteriaResults">;
};
const winStories: Readonly<Record<number, (win: ClosedPov) => WinStory>> = {
  4: (win) => ({
    rationale:
      "Every success criterion was met at the final readout, and the customer champion confirmed the results in writing.",
    evidence: {
      acknowledgmentStatus: "received",
      acknowledgmentEvidence: `Readout follow-up email from the ${win.account} IT service management director on ${readableDate(shift(win.completedOn, 1))}, confirming that the evaluation met every success criterion.`,
      supportingNotes: `The ${win.useCase} evaluation ran for ${elapsedDays(win.actualStartOn, win.completedOn)} days with the IT service desk team. The champion and IT leadership reviewed the measured results at the ${readableDate(win.completedOn)} readout.`,
      objections:
        "Information security wants to review the data-retention summary before rollout beyond the pilot group.",
      commercialNextSteps:
        "The account team will send the rollout proposal and pricing within two weeks of the readout.",
    },
  }),
  12: (win) => ({
    rationale:
      "The evaluation met every success criterion, and IT leadership signed the readout summary.",
    evidence: {
      acknowledgmentStatus: "received",
      acknowledgmentEvidence: `Signed readout summary from the ${win.account} head of IT support, returned on ${readableDate(shift(win.completedOn, 2))}.`,
      supportingNotes: `The ${win.useCase} evaluation ran for ${elapsedDays(win.actualStartOn, win.completedOn)} days. A change freeze moved the final test run ${elapsedDays(win.targetCompletionOn, win.completedOn)} days past the target date, and the champion reviewed the results at the ${readableDate(win.completedOn)} readout.`,
      objections:
        "The change advisory board must approve the production integration before go-live.",
      commercialNextSteps:
        "A mutual close plan is agreed. The account executive will send the order form for a first-quarter start.",
    },
  }),
  20: (win) => ({
    rationale:
      "Every success criterion was met at the final readout. Written sign-off from the champion is still pending.",
    evidence: {
      acknowledgmentStatus: "pending",
      acknowledgmentEvidence: `The champion confirmed the results verbally at the ${readableDate(win.completedOn)} readout. Written sign-off was requested and is expected after the next IT steering meeting.`,
      supportingNotes: `The ${win.useCase} evaluation ran for ${elapsedDays(win.actualStartOn, win.completedOn)} days with the service desk team. The measured results were shared with the champion and the service desk manager after the readout.`,
      objections:
        "The service desk manager wants after-hours escalation coverage confirmed before go-live.",
      commercialNextSteps:
        "The account team will send the pricing proposal once written sign-off arrives.",
    },
  }),
};
const closureReasons: Readonly<Record<number, (pov: ClosedPov) => string>> = {
  5: (pov) =>
    `The ${pov.useCase} evaluation missed a key success criterion at the ${readableDate(pov.completedOn)} readout. The customer will keep its current process for now.`,
  6: () =>
    "Too few requests came through the pilot to measure the success criteria. The customer asked to revisit the evaluation next quarter.",
  7: () =>
    "The customer paused the evaluation for a budget review, then cancelled it before testing finished.",
  13: () =>
    "The final test run fell short of a key success criterion, and the customer chose not to move forward.",
  14: (pov) =>
    `A customer reorganization cut the pilot group short, so the results could not be confirmed at the ${readableDate(pov.completedOn)} readout.`,
  15: () =>
    "The evaluation paused when the executive sponsor left, and the new sponsor cancelled it before the final readout.",
  21: (pov) =>
    `The pilot group did not reach a key success criterion by the ${readableDate(pov.completedOn)} readout, so the customer ended the evaluation.`,
  22: () =>
    "Results differed between the two pilot teams, so the readout could not confirm the success criteria. The customer wants a second round before deciding.",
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
    let clock = options.now;
    const registry = createRegistry(transactional, {
      sourceMode: "hybrid",
      now: () => clock,
      nextPovId: () => nextId,
    });
    const plans = createPlanWorkspaces(db, () => clock, transactional.transact);
    const on = options.now.slice(0, 10);
    // Alerts for existing source issues open at the cohort time, so the
    // closed history replayed below cannot backdate them.
    registry.notifications(admin);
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
    const indexes = rows.map((_, index) => index);
    // Every alert refresh evaluates all POVs. Replaying closed history latest
    // completion first, before any open POV, means a backdated refresh only
    // meets closed POVs, which never alert, and Technical Wins dated after it.
    const closedFirst = indexes
      .filter((index) => closedTimeline[index])
      .sort(
        (a, b) => (closedTimeline[b]?.[3] ?? 0) - (closedTimeline[a]?.[3] ?? 0),
      );
    for (const index of [
      ...closedFirst,
      ...indexes.filter((index) => !closedTimeline[index]),
    ]) {
      const row = rows[index];
      const actor: Actor = {
        id: row.primeSeId,
        role: "se",
        managedTeamIds: [],
      };
      nextId = `${planBackedCohortVersion}:${row.opportunityId}`;
      const name = `${row.accountName} — ${row.opportunityName}`;
      const type = index % 2 ? "labs" : "traditional";
      const phase = index % 8;
      const timeline = closedTimeline[index];
      const closure = timeline && {
        plannedStartOn: shift(on, timeline[0]),
        actualStartOn: shift(on, timeline[1]),
        targetCompletionOn: shift(on, timeline[2]),
        completedOn: shift(on, timeline[3]),
      };
      // Closed POVs record each step on its own date; open POVs use the cohort time.
      const setClock = (date: string, time: string) => {
        clock = closure ? `${date}T${time}:00.000Z` : options.now;
      };
      const registeredOn = closure
        ? shift(closure.plannedStartOn, -requestLeadDays)
        : on;
      setClock(registeredOn, "14:00");
      const registeredAt = clock;
      registry.register(actor, {
        opportunityId: row.opportunityId,
        name,
        type,
      });
      setClock(registeredOn, "14:05");
      registry.assign(admin, nextId, row.primeSeId, row.teamId);
      setClock(registeredOn, "14:15");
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
      setClock(registeredOn, "14:20");
      if (contributorId)
        registry.contributor(admin, nextId, contributorId, "collaborator");
      const environmentDates = planBackedEnvironmentDates(
        registeredAt,
        options.now,
      );
      setClock(environmentDates.provisionedOn, "16:00");
      const environments = cohortSyntheticSources(sources.all("purple_crm"), [
        {
          id: nextId,
          opportunityId: row.opportunityId,
          type,
          ...environmentDates,
        },
      ]);
      if (environments.deferred.length)
        throw new WorkspaceError(409, "cohort_environment_crm_missing");
      const accepted = sourceReconciliation(db, admin.id, clock).accept([
        ...environments.evalInstances,
        ...environments.labs,
      ]);
      if (accepted.conflicting || accepted.unmatched)
        throw new WorkspaceError(409, "cohort_environment_link_failed");
      const detail = registry.detail(actor, nextId);
      const execution: ExecutionInput = {
        name,
        lifecycle: closure
          ? "active"
          : index === 23 || phase === 0
            ? "planned"
            : phase === 2
              ? "on_hold"
              : "active",
        plannedStartOn: closure?.plannedStartOn ?? shift(on, openPlannedStart),
        actualStartOn:
          closure?.actualStartOn ??
          (index === 23 || phase === 0 ? null : shift(on, -7)),
        targetCompletionOn:
          closure?.targetCompletionOn ?? shift(on, phase === 1 ? -1 : 7),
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
      };
      setClock(closure?.actualStartOn ?? on, "15:00");
      registry.editExecution(actor, nextId, execution);
      if (closure && (phase === 4 || phase === 5)) {
        // Wins meet every criterion and losses miss the first mandatory one.
        // Inconclusive and cancelled evaluations record no results.
        const missed =
          phase === 5
            ? Math.max(
                0,
                execution.criteria.findIndex(({ mandatory }) => mandatory),
              )
            : -1;
        setClock(closure.completedOn, "16:00");
        registry.editExecution(actor, nextId, {
          ...execution,
          criteria: execution.criteria.map((criterion, position) => ({
            ...criterion,
            result: position === missed ? "Not met" : "Met",
            evidence: `${position === missed ? "Missed" : "Confirmed"} at the ${readableDate(closure.completedOn)} readout.`,
          })),
        });
      }
      if (closure && phase === 7) {
        setClock(shift(closure.completedOn, -5), "15:00");
        registry.editExecution(actor, nextId, {
          ...execution,
          lifecycle: "on_hold",
        });
      }
      const workDate = closure?.completedOn ?? on;
      setClock(workDate, "16:30");
      registry.effort(actor, nextId, { workDate, minutes: 60 });
      if (contributorId)
        registry.effort(
          { id: contributorId, role: "se", managedTeamIds: [] },
          nextId,
          { workDate, minutes: 30 },
        );
      if (phase === 1)
        registry.risk(
          actor,
          nextId,
          "Schedule review needs management attention.",
        );
      if (closure) {
        const context = {
          ...closure,
          account: row.accountName,
          useCase: opportunityUseCase(row.opportunityName),
        };
        const win = phase === 4 ? winStories[index]?.(context) : undefined;
        const outcome: ClosureOutcome =
          phase === 4
            ? "technical_win"
            : phase === 5
              ? "technical_loss"
              : phase === 6
                ? "inconclusive"
                : "cancelled";
        setClock(closure.completedOn, "17:00");
        registry.close(actor, nextId, {
          outcome,
          completedOn: closure.completedOn,
          rationale:
            win?.rationale ??
            closureReasons[index]?.(context) ??
            "Evaluation review recorded with the current results.",
          evidence: win?.evidence ?? null,
        });
      }
      clock = options.now;
      assignments[index] = {
        povId: nextId,
        opportunityId: row.opportunityId,
        name,
        primarySeId: actor.id,
        teamId: row.teamId,
        planIds,
        appliedPlanId,
        contributorId,
      };
    }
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
