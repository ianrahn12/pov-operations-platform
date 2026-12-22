import { randomUUID } from "node:crypto";
import {
  type Actor,
  canChangeStaffing,
  canClosePov,
  canEditExecution,
  canReadCapturedAttribution,
  canRevokePovParticipation,
  canWriteEffort,
  isAdministrator,
  povReadAccess,
} from "../authorization/policy.ts";
import type {
  ActivityEvent,
  AcknowledgmentStatus,
  ClosureOutcome,
  ContributorKind,
  DataMode,
  PovClosure,
  PovType,
  RiskRule,
  TechnicalWinEvidence,
} from "../contracts/pov.ts";
import type {
  PovDetail,
  ExecutionInput,
  OperationsWorkspace,
  RegistryNotification,
  RegistryIndex,
  RegistryRow,
  RegistrySettings,
} from "../contracts/registry.ts";
import type { RegistryStore } from "../db/registry-store.ts";
import { evaluatePovHealth } from "../domain/registry-health.ts";
import { createRegistryAlerts } from "./registry-alerts.ts";

export class WorkspaceError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

type StoredPov = NonNullable<ReturnType<RegistryStore["find"]>>;
type CloseInput = {
  outcome: ClosureOutcome;
  completedOn: string;
  rationale: string;
  evidence: Omit<TechnicalWinEvidence, "criteriaResults"> | null;
};

const outcomes: ClosureOutcome[] = [
  "technical_win",
  "technical_loss",
  "inconclusive",
  "cancelled",
];

function rowView(
  pov: StoredPov,
  store: RegistryStore,
  at: string,
  access: "full" | "participation",
  rules = store.riskRules(),
): RegistryRow {
  const {
    povId,
    id,
    accountName,
    opportunityName,
    name,
    lifecycle,
    type,
    primeSeName,
    teamName,
    targetCompletionOn,
  } = pov;
  const health = store.healthInputs(povId);
  return {
    povId,
    id,
    accountName,
    opportunityName,
    name,
    lifecycle,
    type,
    primeSeName,
    teamName,
    targetCompletionOn,
    productNames: store.products(povId).map(({ name }) => name),
    health: evaluatePovHealth(
      health ?? {
        ...pov,
        hasCriteria: false,
        sourceGap: null,
      },
      at.slice(0, 10),
      rules,
    ).health,
    reconciliation: access === "full" ? (health?.reconciliation ?? null) : null,
  };
}

export function createRegistry(
  store: RegistryStore,
  options: {
    now?: () => string;
    nextPovId?: () => string;
    sourceMode?: DataMode;
  } = {},
) {
  const now = options.now ?? (() => new Date().toISOString());
  const nextPovId = options.nextPovId ?? randomUUID;
  const alerts = createRegistryAlerts(store);
  const event = (event: Omit<ActivityEvent, "id" | "sourceKey">) => {
    store.event({ ...event, id: randomUUID(), sourceKey: null });
    if (
      [
        "pov_registered",
        "staffing_changed",
        "execution_changed",
        "risk_changed",
        "pov_closed",
      ].includes(event.kind)
    ) {
      alerts.refresh(event.occurredAt);
    }
  };
  const subject = (pov: StoredPov) => ({
    teamId: pov.teamId,
    primeSeId: pov.primeSeId,
    contributorIds: store.contributors(pov.povId),
    closed: pov.lifecycle === "closed",
    everAssigned: pov.everAssigned === 1,
  });

  function findVisible(actor: Actor, id: string) {
    const pov = store.find(id);
    if (!pov) throw new WorkspaceError(404, "pov_not_found");
    const accessSubject = subject(pov);
    const access = povReadAccess(actor, accessSubject);
    if (access === "none") throw new WorkspaceError(404, "pov_not_found");
    return { pov, accessSubject, access };
  }

  function notifications(
    actor: Actor,
    change?: {
      id: string;
      action: "acknowledge" | "resolve";
      reason: string | null;
    },
  ) {
    return store.transact(() => {
      const at = now();
      alerts.refresh(at);
      const persisted = store.notifications();
      const canSeePov = (pov: StoredPov | undefined): pov is StoredPov =>
        pov !== undefined && povReadAccess(actor, subject(pov)) === "full";
      const wins = store.earliestPendingWins();
      const visible = persisted.flatMap((alert) => {
        const own = alerts.owns(actor, alert);
        const oversight = actor.role === "admin" || actor.role === "executive";
        const pov =
          alert.subjectKind === "pov"
            ? store.find(alert.subjectId)
            : alert.subjectKind === "opportunity"
              ? store.find(
                  wins.find(
                    ({ opportunityId }) => opportunityId === alert.subjectId,
                  )?.povId ?? "",
                )
              : undefined;
        if (!own && !oversight) return [];
        if (alert.subjectKind === "pov" && !canSeePov(pov) && !oversight)
          return [];
        if (
          alert.subjectKind === "reconciliation_issue" &&
          actor.role !== "admin"
        )
          return [];
        const target: RegistryNotification["target"] = canSeePov(pov)
          ? { href: `/povs/${encodeURIComponent(pov.povId)}`, label: pov.name }
          : alert.subjectKind === "reconciliation_issue"
            ? { href: "/integrations", label: "Integrations" }
            : null;
        return [alerts.view(actor, alert, target)];
      });
      if (change) {
        const target = visible.find(({ id }) => id === change.id);
        if (!target) throw new WorkspaceError(404, "notification_not_found");
        if (target.resolvedAt) {
          const existing = persisted.find(({ id }) => id === change.id);
          if (
            change.action !== "resolve" ||
            !existing ||
            !alerts.owns(actor, existing)
          )
            throw new WorkspaceError(403, "notification_forbidden");
          return visible;
        }
        if (!target.canAct)
          throw new WorkspaceError(403, "notification_forbidden");
        if (change.action === "acknowledge") {
          store.acknowledgeNotification(change.id, at, actor.id);
          target.acknowledgedAt ??= at;
        } else {
          store.resolveNotification(
            change.id,
            at,
            actor.id,
            change.reason ?? "Resolved by recipient.",
          );
          target.resolvedAt = at;
          target.resolutionReason = change.reason ?? "Resolved by recipient.";
          target.canAct = false;
        }
      }
      return visible.sort(
        (a, b) =>
          Number(Boolean(a.resolvedAt)) - Number(Boolean(b.resolvedAt)) ||
          Number(Boolean(a.acknowledgedAt)) -
            Number(Boolean(b.acknowledgedAt)) ||
          Number(b.severity === "high") - Number(a.severity === "high"),
      );
    });
  }

  return {
    index(actor: Actor): RegistryIndex {
      const at = now();
      const rules = store.riskRules();
      return {
        rows: store.list().flatMap((pov) => {
          const access = povReadAccess(actor, subject(pov));
          return access === "none"
            ? []
            : [rowView(pov, store, at, access, rules)];
        }),
        registrationOpportunities:
          actor.role === "se"
            ? store
                .registrationOpportunities(actor.id)
                .map(({ id, accountName, opportunityName }) => ({
                  id,
                  accountName,
                  opportunityName,
                }))
            : [],
      };
    },
    workspace(actor: Actor, kind: "my" | "team"): OperationsWorkspace {
      if (
        kind === "team" &&
        actor.role !== "manager" &&
        actor.role !== "executive"
      )
        throw new WorkspaceError(403, "team_workspace_forbidden");
      const rows = {
        owned: [] as RegistryRow[],
        collaborating: [] as RegistryRow[],
        team: [] as RegistryRow[],
      };
      const current = new Set<string>();
      const at = now();
      const rules = store.riskRules();
      for (const pov of store.list()) {
        const access = povReadAccess(actor, subject(pov));
        if (access === "none") continue;
        current.add(pov.povId);
        const target =
          kind === "team"
            ? rows.team
            : access === "participation"
              ? rows.collaborating
              : pov.primeSeId === actor.id
                ? rows.owned
                : null;
        if (target) target.push(rowView(pov, store, at, access, rules));
      }
      const effort = store
        .effort()
        .filter(({ contributorTeamId, seId }) =>
          kind === "team"
            ? canReadCapturedAttribution(actor, {
                teamId: contributorTeamId,
                seId,
              })
            : seId === actor.id,
        )
        .map((entry) => {
          const currentDetailVisible = current.has(entry.povId);
          return {
            ...entry,
            povId: currentDetailVisible ? entry.povId : null,
            povName: currentDetailVisible ? entry.povName : "Historical entry",
            currentDetailVisible,
          };
        });
      return { ...rows, effort, notifications: notifications(actor) };
    },
    notifications,
    detail(actor: Actor, id: string): PovDetail {
      const { pov, accessSubject, access } = findVisible(actor, id);
      const at = now();
      const closure = access === "full" ? store.closure(id) : undefined;
      let closureView: PovDetail["closure"] = null;
      if (closure) {
        const {
          accountableSeName,
          teamName,
          criteriaResults,
          acknowledgmentStatus,
          acknowledgmentEvidence,
          supportingNotes,
          objections,
          commercialNextSteps,
          ...fields
        } = closure;
        const snapshot = (
          fields.outcome === "technical_win"
            ? {
                ...fields,
                evidence: {
                  criteriaResults: JSON.parse(criteriaResults ?? "[]"),
                  acknowledgmentStatus:
                    acknowledgmentStatus as AcknowledgmentStatus,
                  acknowledgmentEvidence,
                  supportingNotes,
                  objections,
                  commercialNextSteps,
                },
              }
            : { ...fields, evidence: null }
        ) as PovClosure;
        closureView = { snapshot, accountableSeName, teamName };
      }
      const teamId = pov.teamId;
      const {
        plannedStartOn,
        actualStartOn,
        targetCompletionOn,
        nextSteps,
        risks,
        meaningfulUpdatedAt,
        stage,
        valueCents,
        outcome,
        closedOn,
        forecastCloseOn,
        ae,
      } = pov;
      const full = access === "full";
      const healthInput = full ? store.healthInputs(id) : undefined;
      const healthReasons = healthInput
        ? evaluatePovHealth(
            healthInput,
            at.slice(0, 10),
            store.riskRules(),
          ).execution.map(({ rule, reason }) => ({ ruleId: rule.id, reason }))
        : [];
      // A stored escalation still affects health when its notification rule is disabled.
      if (
        full &&
        pov.lifecycle !== "closed" &&
        pov.manualRiskReason &&
        !healthReasons.some(({ ruleId }) => ruleId === "manual_risk")
      ) {
        healthReasons.unshift({
          ruleId: "manual_risk",
          reason: pov.manualRiskReason,
        });
      }
      const canStaff = canChangeStaffing(actor, accessSubject, teamId ?? "");
      const staffingTeams = canStaff
        ? store
            .teams()
            .filter(({ id }) => canChangeStaffing(actor, accessSubject, id))
            .map((team) => ({
              ...team,
              candidates: store
                .candidates(team.id)
                .filter(({ id }) => !accessSubject.contributorIds.includes(id)),
            }))
        : [];
      return {
        row: rowView(pov, store, at, access),
        healthReasons: full ? healthReasons : null,
        access,
        scope: pov.scope,
        execution: {
          plannedStartOn,
          actualStartOn,
          targetCompletionOn,
          nextSteps,
          risks,
          meaningfulUpdatedAt,
        },
        commercial: full
          ? { stage, valueCents, outcome, closedOn, forecastCloseOn, ae }
          : null,
        contributors: store.contributorDetails(id),
        canRevokeContributors: canRevokePovParticipation(actor, accessSubject),
        activity: full
          ? store
              .activity(id)
              .filter(
                (item) =>
                  item.kind !== "effort_saved" ||
                  actor.role === "admin" ||
                  actor.role === "executive" ||
                  item.actorId === actor.id ||
                  (actor.role === "manager" &&
                    actor.managedTeamIds.includes(
                      String(
                        (item.after as { contributorTeamId?: string } | null)
                          ?.contributorTeamId,
                      ),
                    )),
              )
          : [],
        effort: store.effort(id).filter(({ seId, contributorTeamId }) =>
          canReadCapturedAttribution(actor, {
            seId,
            teamId: contributorTeamId,
          }),
        ),
        canWriteOwnEffort: canWriteEffort(actor, accessSubject, actor.id),
        executionEditor: canEditExecution(actor, accessSubject)
          ? {
              products: store
                .products()
                .filter(
                  (product) =>
                    product.enabled ||
                    store.products(id).some(({ id }) => id === product.id),
                ),
              manualRiskReason: pov.manualRiskReason,
            }
          : null,
        products: store.products(id),
        criteria: store.criteria(id),
        environments: full ? store.environments(id) : [],
        labs: full ? store.labs(id) : [],
        closure: closureView,
        staffing: canStaff
          ? {
              currentPrimeSeId: pov.primeSeId,
              currentTeamId: teamId,
              candidates:
                staffingTeams.find(({ id }) => id === teamId)?.candidates ?? [],
              teams: staffingTeams,
              contributorCandidates: store
                .people()
                .filter(({ id }) => id !== pov.primeSeId)
                .map(({ id, name, practice, teamId, teamName }) => ({
                  id,
                  name,
                  practice,
                  teamId,
                  teamName,
                })),
            }
          : null,
        closureOutcomes: outcomes.filter((outcome) =>
          canClosePov(actor, accessSubject, outcome),
        ),
      };
    },
    register(
      actor: Actor,
      input: { opportunityId: string; name: string; type: PovType },
    ) {
      if (actor.role !== "se")
        throw new WorkspaceError(403, "registration_forbidden");
      return store.transact(() => {
        const opportunity = store
          .registrationOpportunities(actor.id)
          .find(({ id }) => id === input.opportunityId);
        if (!opportunity)
          throw new WorkspaceError(404, "opportunity_not_found");
        const { teamId, primeSeId, assignmentOrigin } = opportunity;
        const id = nextPovId();
        const at = now();
        store.register({
          id,
          ...input,
          teamId,
          primeSeId,
          assignmentOrigin,
          createdAt: at,
        });
        event({
          povId: id,
          actorId: actor.id,
          kind: "pov_registered",
          occurredAt: at,
          before: null,
          after: { lifecycle: "planned", teamId, primeSeId, assignmentOrigin },
          reason: null,
        });
        const pov = store.find(id);
        return {
          povId: id,
          canView:
            pov !== undefined && povReadAccess(actor, subject(pov)) !== "none",
        };
      });
    },
    assign(
      actor: Actor,
      id: string,
      primeSeId: string | null,
      nextTeamId?: string,
    ) {
      store.transact(() => {
        const { pov, accessSubject } = findVisible(actor, id);
        const teamId = nextTeamId ?? pov.teamId;
        if (!teamId || !canChangeStaffing(actor, accessSubject, teamId))
          throw new WorkspaceError(403, "staffing_forbidden");
        if (!store.teams().some(({ id }) => id === teamId))
          throw new WorkspaceError(400, "invalid_team");
        if (
          primeSeId !== null &&
          (!store.candidates(teamId).some(({ id }) => id === primeSeId) ||
            accessSubject.contributorIds.includes(primeSeId))
        ) {
          throw new WorkspaceError(400, "invalid_prime_se");
        }
        if (
          pov.primeSeId === primeSeId &&
          pov.teamId === teamId &&
          pov.assignmentOrigin === "local"
        )
          return;
        const at = now();
        store.assign(id, primeSeId, teamId, at);
        event({
          povId: id,
          actorId: actor.id,
          kind: "staffing_changed",
          occurredAt: at,
          before: {
            teamId: pov.teamId,
            primeSeId: pov.primeSeId,
            assignmentOrigin: pov.assignmentOrigin,
          },
          after: { teamId, primeSeId, assignmentOrigin: "local" },
          reason: null,
        });
      });
      return this.detail(actor, id);
    },
    contributor(
      actor: Actor,
      id: string,
      seId: string,
      kind: ContributorKind | null,
    ) {
      store.transact(() => {
        const { pov, accessSubject } = findVisible(actor, id);
        const allowed =
          kind === null
            ? canRevokePovParticipation(actor, accessSubject)
            : canChangeStaffing(actor, accessSubject, pov.teamId ?? "");
        if (!allowed) throw new WorkspaceError(403, "staffing_forbidden");
        const members = store.contributorDetails(id);
        const current = members.find((member) => member.seId === seId);
        if ((current?.kind ?? null) === kind) return;
        if (
          kind &&
          (pov.primeSeId === seId ||
            !store.people().some(({ id }) => id === seId))
        )
          throw new WorkspaceError(400, "invalid_contributor");
        const at = now();
        function change(
          seId: string,
          before: ContributorKind | null,
          after: ContributorKind | null,
        ) {
          store.writeContributor(id, seId, after, at);
          event({
            povId: id,
            actorId: actor.id,
            kind: "contributor_changed",
            occurredAt: at,
            before: before ? { seId, kind: before } : null,
            after: after ? { seId, kind: after } : null,
            reason: null,
          });
        }
        const designated =
          kind === "servicenow_se"
            ? members.find((member) => member.kind === kind)
            : undefined;
        if (designated)
          change(designated.seId, designated.kind, "collaborator");
        change(seId, current?.kind ?? null, kind);
      });
      return this.detail(actor, id);
    },
    effort(
      actor: Actor,
      id: string,
      input: { seId?: string; workDate: string; minutes: number },
    ) {
      store.transact(() => {
        const { accessSubject } = findVisible(actor, id);
        if (!canWriteEffort(actor, accessSubject, input.seId ?? actor.id))
          throw new WorkspaceError(403, "effort_forbidden");
        const prior = store
          .effort(id)
          .find(
            ({ seId, workDate }) =>
              seId === actor.id && workDate === input.workDate,
          );
        if (prior?.minutes === input.minutes) return;
        const at = now();
        const entry = {
          id: prior?.id ?? randomUUID(),
          povId: id,
          seId: actor.id,
          workDate: input.workDate,
          minutes: input.minutes,
          contributorTeamId: prior
            ? prior.contributorTeamId
            : (store.people().find(({ id }) => id === actor.id)?.teamId ??
              null),
          createdAt: prior?.createdAt ?? at,
          updatedAt: at,
        };
        store.writeEffort(entry);
        event({
          povId: id,
          actorId: actor.id,
          kind: "effort_saved",
          occurredAt: at,
          before: prior ? { id: prior.id, minutes: prior.minutes } : null,
          after: {
            id: entry.id,
            minutes: entry.minutes,
            workDate: entry.workDate,
            contributorTeamId: entry.contributorTeamId,
          },
          reason: null,
        });
      });
      return this.detail(actor, id);
    },
    editExecution(actor: Actor, id: string, input: ExecutionInput) {
      store.transact(() => {
        const { pov, accessSubject } = findVisible(actor, id);
        if (!canEditExecution(actor, accessSubject))
          throw new WorkspaceError(403, "execution_forbidden");
        if (input.lifecycle === "active" && !input.actualStartOn)
          throw new WorkspaceError(400, "actual_start_required");
        if (
          input.actualStartOn &&
          input.targetCompletionOn &&
          input.targetCompletionOn < input.actualStartOn
        )
          throw new WorkspaceError(400, "target_before_start");
        const currentProducts = store.products(id);
        const permitted = store
          .products()
          .filter(
            ({ id, enabled }) =>
              enabled || currentProducts.some((product) => product.id === id),
          );
        if (
          input.productIds.some(
            (id) => !permitted.some((product) => product.id === id),
          )
        )
          throw new WorkspaceError(400, "invalid_product");
        input.productIds = Array.from(
          new Set(["moveworks", ...input.productIds]),
        ).sort();
        const previous: ExecutionInput = {
          name: pov.name,
          lifecycle: pov.lifecycle as ExecutionInput["lifecycle"],
          actualStartOn: pov.actualStartOn,
          plannedStartOn: pov.plannedStartOn,
          targetCompletionOn: pov.targetCompletionOn,
          scope: pov.scope,
          risks: pov.risks,
          nextSteps: pov.nextSteps,
          productIds: currentProducts.map(({ id }) => id).sort(),
          criteria: store
            .criteria(id)
            .map(({ text, target, mandatory, result, evidence }) => ({
              text,
              target,
              mandatory,
              result,
              evidence,
            })),
        };
        if (JSON.stringify(previous) === JSON.stringify(input)) return;
        const at = now();
        store.writeExecution(id, input, at, randomUUID);
        event({
          povId: id,
          actorId: actor.id,
          kind: "execution_changed",
          occurredAt: at,
          before: { ...previous },
          after: { ...input },
          reason: null,
        });
      });
      return this.detail(actor, id);
    },
    risk(actor: Actor, id: string, reason: string | null) {
      store.transact(() => {
        const { pov, accessSubject } = findVisible(actor, id);
        if (!canEditExecution(actor, accessSubject))
          throw new WorkspaceError(403, "execution_forbidden");
        if (pov.manualRiskReason === reason) return;
        const at = now();
        store.manualRisk(id, reason, actor.id, at);
        event({
          povId: id,
          actorId: actor.id,
          kind: "risk_changed",
          occurredAt: at,
          before: pov.manualRiskReason,
          after: reason,
          reason,
        });
      });
      return this.detail(actor, id);
    },
    close(actor: Actor, id: string, input: CloseInput) {
      store.transact(() => {
        const { pov, accessSubject } = findVisible(actor, id);
        if (!pov.teamId || !canClosePov(actor, accessSubject, input.outcome))
          throw new WorkspaceError(403, "closure_forbidden");
        if (pov.actualStartOn && input.completedOn < pov.actualStartOn)
          throw new WorkspaceError(400, "completion_before_start");
        const recordedAt = now();
        const fields = {
          povId: id,
          completedOn: input.completedOn,
          rationale: input.rationale,
          recordedAt,
          recordedById: actor.id,
          teamId: pov.teamId,
          actualStartOn: pov.actualStartOn,
        };
        let snapshot: PovClosure;
        if (
          input.outcome === "technical_win" &&
          input.evidence &&
          pov.primeSeId
        ) {
          const criteriaResults = store
            .criteria(id)
            .map(({ id, text, target, mandatory, result, evidence }) => ({
              id,
              text,
              target,
              mandatory,
              result,
              evidence,
            }));
          snapshot = {
            ...fields,
            outcome: input.outcome,
            accountableSeId: pov.primeSeId,
            winOn: input.completedOn,
            evidence: { ...input.evidence, criteriaResults },
          };
        } else if (input.outcome === "cancelled") {
          snapshot = {
            ...fields,
            outcome: input.outcome,
            accountableSeId: pov.primeSeId,
            winOn: null,
            evidence: null,
          };
        } else if (
          (input.outcome === "technical_loss" ||
            input.outcome === "inconclusive") &&
          pov.primeSeId
        ) {
          snapshot = {
            ...fields,
            outcome: input.outcome,
            accountableSeId: pov.primeSeId,
            winOn: null,
            evidence: null,
          };
        } else {
          throw new WorkspaceError(400, "invalid_closure");
        }
        store.close(snapshot);
        event({
          povId: id,
          actorId: actor.id,
          kind: "pov_closed",
          occurredAt: recordedAt,
          before: { lifecycle: pov.lifecycle },
          after: {
            lifecycle: "closed",
            outcome: snapshot.outcome,
            completedOn: snapshot.completedOn,
            accountableSeId: snapshot.accountableSeId,
            teamId: snapshot.teamId,
          },
          reason: input.rationale,
        });
      });
      return this.detail(actor, id);
    },
    settings(actor: Actor): RegistrySettings {
      requireAdministrator(actor);
      return {
        mode: options.sourceMode ?? "offline",
        teams: store.teams(),
        products: store.products(),
        riskRules: store.riskRules(),
      };
    },
    configureRiskRule(actor: Actor, rule: RiskRule) {
      requireAdministrator(actor);
      store.transact(() => {
        const prior = store.riskRules().find(({ id }) => id === rule.id);
        if (!prior) throw new WorkspaceError(404, "risk_rule_not_found");
        if ((prior.threshold === null) !== (rule.threshold === null))
          throw new WorkspaceError(400, "invalid_risk_rule");
        if (JSON.stringify(prior) !== JSON.stringify(rule))
          store.saveRule(rule, false);
        alerts.refresh(now());
      });
      return this.settings(actor);
    },
  };
}

export function requireAdministrator(actor: Actor) {
  if (!isAdministrator(actor)) throw new WorkspaceError(403, "admin_required");
}
