import type {
  OrgDimensions,
  Opportunity,
  Pov,
  PovClosure,
  PovEffort,
  ReconciliationStatus,
} from "../contracts/pov.ts";
import type { ReportFilters, ReportGroup } from "../contracts/reporting.ts";

export type ReportingPov = Pick<
  Pov,
  | "id"
  | "opportunityId"
  | "name"
  | "type"
  | "lifecycle"
  | "primeSeId"
  | "teamId"
  | "everAssigned"
> & {
  productIds: string[];
  contributorIds: string[];
  environmentCount: number;
};

export type ReportingOpportunity = Pick<
  Opportunity,
  "id" | "name" | "valueCents" | "outcome" | "closedWonCents" | "closedOn"
> & {
  accountName: string;
  dimensions: OrgDimensions;
};
export type ReportingClosure = Pick<
  PovClosure,
  | "povId"
  | "outcome"
  | "teamId"
  | "accountableSeId"
  | "completedOn"
  | "actualStartOn"
  | "winOn"
>;
export type ReportingEffort = Pick<
  PovEffort,
  "id" | "povId" | "seId" | "contributorTeamId" | "workDate" | "minutes"
>;
export type ReportingOperations = {
  atRisk: boolean | null;
  reconciliation: ReconciliationStatus | null;
  complete: boolean | null;
};
export type ReportFacts = {
  povs: readonly ReportingPov[];
  opportunities: readonly ReportingOpportunity[];
  closures: readonly ReportingClosure[];
  effort: readonly ReportingEffort[];
  managersByTeam: ReadonlyMap<string, readonly string[]>;
};

type Context = {
  pov: ReportingPov;
  opportunity: ReportingOpportunity;
  teamId: string | null;
  seId: string | null;
  managerIds: readonly string[];
};

type Dated = { on: string };
type Live = Context & { operations: ReportingOperations };
type Closed = Context &
  Dated & { closure: ReportingClosure; durationDays: number | null };
type Effort = Context & Dated & { entry: ReportingEffort; viewPov: boolean };
type ActiveValue = { opportunity: ReportingOpportunity; evidence: Live[] };
type Commercial = {
  opportunity: ReportingOpportunity;
  evidence: Closed[];
  on: string;
  lagDays: number | null;
};

export type ReportCohorts = {
  current: Live[];
  closures: Closed[];
  effort: Effort[];
  activeValue: ActiveValue[];
  commercial: Commercial[];
};
type Visibility = {
  live: (pov: ReportingPov) => boolean;
  effortContext: (pov: ReportingPov) => boolean;
  captured: (teamId: string | null, seId: string | null) => boolean;
  operations: (povId: string) => ReportingOperations;
};

export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

export function calendarDays(
  from: string | null,
  to: string | null,
): number | null {
  if (!from || !to || !isCalendarDate(from) || !isCalendarDate(to) || to < from)
    return null;
  return (Date.parse(to) - Date.parse(from)) / 86_400_000;
}

function inPeriod(on: string, { from, to }: ReportFilters) {
  return isCalendarDate(on) && (!from || from <= on) && (!to || on <= to);
}

function selected(
  allowed: string[] | undefined,
  values: readonly (string | null)[],
) {
  return (
    !allowed?.length ||
    values.some((value) => value !== null && allowed.includes(value))
  );
}

function matches(
  { pov, opportunity, teamId, seId, managerIds }: Context,
  filters: ReportFilters,
) {
  const { geo, country, usMajorArea } = opportunity.dimensions;
  return (
    selected(filters.geo, [geo]) &&
    selected(filters.country, [country]) &&
    selected(filters.usMajorArea, [usMajorArea]) &&
    selected(filters.team, [teamId]) &&
    selected(filters.manager, managerIds) &&
    selected(filters.se, [seId]) &&
    selected(filters.product, pov.productIds) &&
    selected(filters.type, [pov.type])
  );
}

function append<T>(groups: Map<string, T[]>, key: string, item: T) {
  const group = groups.get(key);
  if (group) group.push(item);
  else groups.set(key, [item]);
}

export function buildReportCohorts(
  facts: ReportFacts,
  scope: Visibility,
  filters: ReportFilters,
): ReportCohorts {
  const povs = new Map(facts.povs.map((pov) => [pov.id, pov]));
  const opportunities = new Map(
    facts.opportunities.map((opportunity) => [opportunity.id, opportunity]),
  );
  const context = (
    pov: ReportingPov,
    teamId: string | null,
    seId: string | null,
  ): Context | undefined => {
    const opportunity = opportunities.get(pov.opportunityId);
    if (!opportunity) return;
    return {
      pov,
      opportunity,
      teamId,
      seId,
      managerIds: facts.managersByTeam.get(teamId ?? "") ?? [],
    };
  };
  const current: Live[] = [];
  const activeByOpportunity = new Map<string, Live[]>();
  for (const pov of povs.values()) {
    if (!scope.live(pov)) continue;
    const row = context(pov, pov.teamId, pov.primeSeId);
    if (!row || !matches(row, filters)) continue;
    const live = { ...row, operations: scope.operations(pov.id) };
    current.push(live);
    if (pov.lifecycle === "active")
      append(activeByOpportunity, pov.opportunityId, live);
  }
  const activeValue = Array.from(activeByOpportunity.values(), (evidence) => ({
    opportunity: evidence[0].opportunity,
    evidence,
  }));

  // The first-win anchor is global. Only the second pass can admit evidence to the response.
  const allClosures = new Map(
    facts.closures.map((closure) => [closure.povId, closure]),
  );
  const firstWin = new Map<string, string>();
  for (const closure of allClosures.values()) {
    const opportunityId = povs.get(closure.povId)?.opportunityId;
    const on = closure.winOn;
    if (
      !opportunityId ||
      closure.outcome !== "technical_win" ||
      !on ||
      !isCalendarDate(on)
    )
      continue;
    const previous = firstWin.get(opportunityId);
    if (!previous || on < previous) firstWin.set(opportunityId, on);
  }

  const closures: Closed[] = [];
  const winsByOpportunity = new Map<string, Closed[]>();
  for (const closure of allClosures.values()) {
    const pov = povs.get(closure.povId);
    if (!pov || !scope.captured(closure.teamId, closure.accountableSeId))
      continue;
    const row = context(pov, closure.teamId, closure.accountableSeId);
    if (!row || !matches(row, filters)) continue;
    const closed = {
      ...row,
      on: closure.completedOn,
      closure,
      durationDays: calendarDays(closure.actualStartOn, closure.completedOn),
    };
    if (inPeriod(closed.on, filters)) closures.push(closed);
    if (
      closure.outcome === "technical_win" &&
      closure.winOn &&
      isCalendarDate(closure.winOn)
    )
      append(winsByOpportunity, pov.opportunityId, closed);
  }
  const commercial: Commercial[] = [];
  for (const [id, evidence] of winsByOpportunity) {
    const on = firstWin.get(id);
    if (!on || !inPeriod(on, filters)) continue;
    const { opportunity } = evidence[0];
    const resolved =
      opportunity.outcome === "won" || opportunity.outcome === "lost";
    commercial.push({
      opportunity,
      evidence,
      on,
      lagDays: resolved ? calendarDays(on, opportunity.closedOn) : null,
    });
  }

  const effort: Effort[] = [];
  for (const entry of new Map(
    facts.effort.map((entry) => [entry.id, entry]),
  ).values()) {
    if (
      !scope.captured(entry.contributorTeamId, entry.seId) ||
      !inPeriod(entry.workDate, filters)
    )
      continue;
    const pov = povs.get(entry.povId);
    if (!pov) continue;
    const row = context(pov, entry.contributorTeamId, entry.seId);
    if (row && matches(row, filters))
      effort.push({
        ...row,
        entry,
        on: entry.workDate,
        viewPov: scope.effortContext(pov),
      });
  }

  return { current, closures, effort, activeValue, commercial };
}

const UNMAPPED = "~";
export const restrictedPovBucket = "~restricted";
export function reportBuckets(
  context: Context,
  group: ReportGroup,
  products?: string[],
  on?: string,
): string[] {
  const dimensions = context.opportunity.dimensions;
  switch (group) {
    case "geo":
      return [dimensions.geo ?? UNMAPPED];
    case "country":
      return [dimensions.country ?? UNMAPPED];
    case "usMajorArea":
      return [dimensions.usMajorArea ?? UNMAPPED];
    case "team":
      return [context.teamId ?? UNMAPPED];
    case "manager":
      return context.managerIds.length ? [...context.managerIds] : [UNMAPPED];
    case "se":
      return [context.seId ?? UNMAPPED];
    case "product":
      return context.pov.productIds.filter(
        (id) => !products?.length || products.includes(id),
      );
    case "type":
      return [context.pov.type];
    case "pov":
      return [context.pov.id];
    case "month":
      return on ? [on.slice(0, 7)] : [];
  }
}

export function groupReportCohorts(
  cohorts: ReportCohorts,
  group: ReportGroup,
  products?: string[],
) {
  const buckets = new Map<string, ReportCohorts>();
  const get = (id: string) => {
    let bucket = buckets.get(id);
    if (!bucket) {
      bucket = {
        current: [],
        closures: [],
        effort: [],
        activeValue: [],
        commercial: [],
      };
      buckets.set(id, bucket);
    }
    return bucket;
  };
  for (const live of cohorts.current)
    for (const key of new Set(reportBuckets(live, group, products)))
      get(key).current.push(live);
  for (const closed of cohorts.closures)
    for (const key of new Set(
      reportBuckets(closed, group, products, closed.on),
    ))
      get(key).closures.push(closed);
  for (const effort of cohorts.effort) {
    const keys =
      group === "pov" && !effort.viewPov
        ? [restrictedPovBucket]
        : reportBuckets(effort, group, products, effort.on);
    for (const key of new Set(keys)) get(key).effort.push(effort);
  }
  for (const active of cohorts.activeValue) {
    const matches = new Map<string, Live[]>();
    for (const live of active.evidence)
      for (const key of new Set(reportBuckets(live, group, products)))
        append(matches, key, live);
    for (const [key, evidence] of matches)
      get(key).activeValue.push({ ...active, evidence });
  }
  for (const commercial of cohorts.commercial) {
    const matches = new Map<string, Closed[]>();
    for (const closed of commercial.evidence)
      for (const key of new Set(
        reportBuckets(closed, group, products, commercial.on),
      ))
        append(matches, key, closed);
    for (const [key, evidence] of matches)
      get(key).commercial.push({ ...commercial, evidence });
  }
  return buckets;
}
