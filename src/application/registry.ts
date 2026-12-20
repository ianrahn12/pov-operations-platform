import { randomUUID } from "node:crypto";
import {
  type Actor,
  canChangeStaffing,
  canClosePov,
  isAdministrator,
  povReadAccess,
} from "../authorization/policy.ts";
import type {
  ActivityEvent,
  AcknowledgmentStatus,
  ClosureOutcome,
  PovClosure,
  PovType,
  TechnicalWinEvidence,
} from "../contracts/pov.ts";
import type {
  PovDetail,
  RegistryIndex,
  RegistryRow,
  RegistrySettings,
} from "../contracts/registry.ts";
import type { RegistryStore } from "../db/registry-store.ts";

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

function rowView(pov: StoredPov): RegistryRow {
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
  } = pov;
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
  };
}

export function createRegistry(
  store: RegistryStore,
  options: {
    now?: () => string;
    nextPovId?: () => string;
  } = {},
) {
  const now = options.now ?? (() => new Date().toISOString());
  const nextPovId = options.nextPovId ?? randomUUID;
  const event = (event: Omit<ActivityEvent, "id" | "sourceKey">) =>
    store.event({ ...event, id: randomUUID(), sourceKey: null });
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

  return {
    index(actor: Actor): RegistryIndex {
      return {
        rows: store
          .list()
          .filter((pov) => povReadAccess(actor, subject(pov)) !== "none")
          .map(rowView),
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
    detail(actor: Actor, id: string): PovDetail {
      const { pov, accessSubject, access } = findVisible(actor, id);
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
      return {
        row: rowView(pov),
        scope: pov.scope,
        products: store.products(id),
        criteria: store.criteria(id),
        environments: access === "full" ? store.environments(id) : [],
        closure: closureView,
        staffing:
          teamId !== null && canChangeStaffing(actor, accessSubject, teamId)
            ? {
                currentPrimeSeId: pov.primeSeId,
                candidates: store
                  .candidates(teamId)
                  .filter(
                    (person) =>
                      !accessSubject.contributorIds.includes(person.id),
                  ),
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
    assign(actor: Actor, id: string, primeSeId: string) {
      store.transact(() => {
        const { pov, accessSubject } = findVisible(actor, id);
        const teamId = pov.teamId;
        if (!teamId || !canChangeStaffing(actor, accessSubject, teamId))
          throw new WorkspaceError(403, "staffing_forbidden");
        if (
          !store.candidates(teamId).some(({ id }) => id === primeSeId) ||
          accessSubject.contributorIds.includes(primeSeId)
        ) {
          throw new WorkspaceError(400, "invalid_prime_se");
        }
        if (pov.primeSeId === primeSeId && pov.assignmentOrigin === "local")
          return;
        const at = now();
        store.assign(id, primeSeId, at);
        event({
          povId: id,
          actorId: actor.id,
          kind: "staffing_changed",
          occurredAt: at,
          before: {
            teamId,
            primeSeId: pov.primeSeId,
            assignmentOrigin: pov.assignmentOrigin,
          },
          after: { teamId, primeSeId, assignmentOrigin: "local" },
          reason: null,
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
        mode: "offline",
        teams: store.teams(),
        products: store.products(),
      };
    },
  };
}

export function requireAdministrator(actor: Actor) {
  if (!isAdministrator(actor)) throw new WorkspaceError(403, "admin_required");
}
