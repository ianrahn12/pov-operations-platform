import {
  type Actor,
  canReadCapturedAttribution,
  povReadAccess,
} from "../authorization/policy.ts";
import type {
  ReportChoices,
  ReportDimension,
  ReportFilters,
  ReportGroup,
  ReportMetric,
  ReportMetricId,
  ReportOpportunityRow,
  ReportOption,
  ReportResponse,
  ReportRow,
} from "../contracts/reporting.ts";
import {
  reportMultiselects,
  reportTypeLabels,
} from "../contracts/reporting.ts";
import {
  buildReportCohorts,
  groupReportCohorts,
  restrictedPovBucket,
  type ReportCohorts,
  type ReportFacts,
  type ReportingOperations,
  type ReportingPov,
} from "../domain/reporting-cohorts.ts";

export type ReportingData = ReportFacts & {
  people: ReadonlyMap<string, string>;
  teams: ReadonlyMap<string, string>;
  products: ReadonlyMap<string, string>;
};
export type ReportingStore = { read: () => ReportingData };
export type ReportingQuery = {
  filters: ReportFilters;
  group: ReportGroup;
  metric?: ReportMetricId;
  bucket?: string;
};
export type ReportingOperationsReader = (id: string) => ReportingOperations;

type MetricSelection = {
  metric: ReportMetric;
  rows: () => ReportRow[];
};

function reportMetrics(cohort: ReportCohorts, data: ReportingData) {
  const teams = data.teams;
  const people = data.people;
  const attribution = (row: {
    seId: string | null;
    teamId: string | null;
  }) => ({
    se: row.seId ? (people.get(row.seId) ?? null) : null,
    team: row.teamId ? (teams.get(row.teamId) ?? null) : null,
  });
  const visiblePov = ({ id, name }: ReportingPov) => ({ id, name });
  const projectLive = (row: ReportCohorts["current"][number]): ReportRow => {
    const { pov, operations } = row;
    return {
      kind: "pov",
      ...visiblePov(pov),
      ...attribution(row),
      type: pov.type,
      lifecycle: pov.lifecycle,
      environmentCount: pov.environmentCount,
      atRisk: operations.atRisk,
      reconciliation: operations.reconciliation,
      complete: operations.complete,
    };
  };
  const projectClosure = (
    row: ReportCohorts["closures"][number],
  ): ReportRow => ({
    kind: "closure",
    ...visiblePov(row.pov),
    ...attribution(row),
    type: row.pov.type,
    completedOn: row.on,
    outcome: row.closure.outcome,
    durationDays: row.durationDays,
  });
  const projectEffort = (row: ReportCohorts["effort"][number]): ReportRow => ({
    kind: "effort",
    id: row.entry.id,
    ...attribution(row),
    pov: row.viewPov ? visiblePov(row.pov) : null,
    type: row.pov.type,
    workDate: row.on,
    minutes: row.entry.minutes,
  });
  const projectOpportunity = (
    row:
      | ReportCohorts["commercial"][number]
      | ReportCohorts["activeValue"][number],
  ): ReportOpportunityRow => {
    const { opportunity, evidence } = row;
    const fromWin = "on" in row;
    return {
      kind: "opportunity",
      id: opportunity.id,
      name: opportunity.name,
      account: opportunity.accountName,
      basis: fromWin ? "first_win" : "active",
      firstWinOn: fromWin ? row.on : null,
      valueCents: opportunity.valueCents,
      outcome: opportunity.outcome,
      closedWonCents:
        opportunity.outcome === "won" ? opportunity.closedWonCents : null,
      lagDays: fromWin ? row.lagDays : null,
      povs: evidence.map(({ pov }) => visiblePov(pov)),
    };
  };
  const result = new Map<ReportMetricId, MetricSelection>();
  const add = <T>(
    id: ReportMetricId,
    label: string,
    basis: ReportMetric["basis"],
    selection: T[],
    project: (row: T) => ReportRow,
    unit: ReportMetric["unit"] = "count",
    value: number | null = selection.length,
    numerator?: number,
  ) =>
    result.set(id, {
      metric: {
        id,
        label,
        unit,
        value,
        basis,
        cohortSize: selection.length,
        ...(numerator === undefined ? {} : { numerator }),
      },
      rows: () => selection.map(project),
    });
  const sum = <T>(rows: T[], value: (row: T) => number) =>
    rows.reduce((total, row) => total + value(row), 0);
  const ratio = (count: number, total: number) =>
    total ? count / total : null;
  const { current, closures, activeValue, commercial, effort } = cohort;
  const open = current.filter(({ pov }) => pov.lifecycle !== "closed");
  const active = open.filter(({ pov }) => pov.lifecycle === "active");
  const knownActiveValue = activeValue.filter(
    ({ opportunity }) => opportunity.valueCents !== null,
  );
  const atRisk = active.filter(
    ({ operations }) => operations.atRisk === true,
  ).length;
  const complete = current.filter(
    ({ operations }) => operations.complete === true,
  ).length;
  add("open", "Open POVs", "current", open, projectLive);
  add(
    "planned",
    "Planned POVs",
    "current",
    open.filter(({ pov }) => pov.lifecycle === "planned"),
    projectLive,
  );
  add("active", "Active POVs", "current", active, projectLive);
  add(
    "on_hold",
    "On Hold POVs",
    "current",
    open.filter(({ pov }) => pov.lifecycle === "on_hold"),
    projectLive,
  );
  add(
    "unassigned",
    "Unassigned open POVs",
    "current",
    open.filter(({ seId }) => seId === null),
    projectLive,
  );
  add(
    "active_value",
    "Known active opportunity value",
    "current",
    knownActiveValue,
    projectOpportunity,
    "cents",
    knownActiveValue.length
      ? sum(knownActiveValue, ({ opportunity }) => opportunity.valueCents ?? 0)
      : null,
  );
  add(
    "at_risk",
    "Active POVs at risk",
    "current",
    active,
    projectLive,
    "percent",
    active.some(({ operations }) => operations.atRisk === null)
      ? null
      : ratio(atRisk, active.length),
    atRisk,
  );
  add(
    "complete",
    "Data completeness",
    "current",
    current,
    projectLive,
    "percent",
    current.some(({ operations }) => operations.complete === null)
      ? null
      : ratio(complete, current.length),
    complete,
  );
  add(
    "environments",
    "Linked environments (open POVs)",
    "current",
    open,
    projectLive,
    "count",
    sum(open, ({ pov }) => pov.environmentCount),
  );
  const duration = closures.filter(({ durationDays }) => durationDays !== null);
  const decisions = closures.filter(
    ({ closure }) =>
      closure.outcome === "technical_win" ||
      closure.outcome === "technical_loss",
  );
  const technicalWins = decisions.filter(
    ({ closure }) => closure.outcome === "technical_win",
  ).length;
  add("closures", "POV throughput", "completion", closures, projectClosure);
  add(
    "technical_rate",
    "Decided technical win rate",
    "completion",
    decisions,
    projectClosure,
    "percent",
    ratio(technicalWins, decisions.length),
    technicalWins,
  );
  for (const [outcome, label] of [
    ["technical_win", "Technical Wins"],
    ["technical_loss", "Technical Losses"],
    ["inconclusive", "Inconclusive"],
    ["cancelled", "Cancelled"],
  ] as const)
    add(
      outcome,
      label,
      "completion",
      closures.filter(({ closure }) => closure.outcome === outcome),
      projectClosure,
    );
  add(
    "duration",
    "Average POV duration",
    "completion",
    duration,
    projectClosure,
    "days",
    duration.length
      ? sum(duration, (row) => row.durationDays ?? 0) / duration.length
      : null,
  );
  const resolved = commercial.filter(
    ({ opportunity }) =>
      opportunity.outcome === "won" || opportunity.outcome === "lost",
  );
  const won = resolved.filter(
    ({ opportunity }) => opportunity.outcome === "won",
  );
  const knownTechnicalValue = commercial.filter(
    ({ opportunity }) => opportunity.valueCents !== null,
  );
  const knownWonValue = won.filter(
    ({ opportunity }) => opportunity.closedWonCents !== null,
  );
  const lag = resolved.filter(({ lagDays }) => lagDays !== null);
  add(
    "commercial",
    "Technically won opportunities",
    "first_win",
    commercial,
    projectOpportunity,
  );
  add(
    "conversion",
    "Resolved commercial conversion",
    "first_win",
    resolved,
    projectOpportunity,
    "percent",
    ratio(won.length, resolved.length),
    won.length,
  );
  add("won", "CRM Closed Won", "first_win", won, projectOpportunity);
  add(
    "lost",
    "CRM Closed Lost",
    "first_win",
    resolved.filter(({ opportunity }) => opportunity.outcome === "lost"),
    projectOpportunity,
  );
  add(
    "pending",
    "Pending commercial conversion",
    "first_win",
    commercial.filter(({ opportunity }) => opportunity.outcome === "pending"),
    projectOpportunity,
  );
  add(
    "unknown",
    "Unknown CRM outcome",
    "first_win",
    commercial.filter(({ opportunity }) => opportunity.outcome === null),
    projectOpportunity,
  );
  add(
    "technical_value",
    "Known technical win opportunity value",
    "first_win",
    knownTechnicalValue,
    projectOpportunity,
    "cents",
    knownTechnicalValue.length
      ? sum(
          knownTechnicalValue,
          ({ opportunity }) => opportunity.valueCents ?? 0,
        )
      : null,
  );
  add(
    "won_value",
    "Recorded closed-won value",
    "first_win",
    knownWonValue,
    projectOpportunity,
    "cents",
    knownWonValue.length
      ? sum(knownWonValue, ({ opportunity }) => opportunity.closedWonCents ?? 0)
      : null,
  );
  add(
    "close_lag",
    "Average first-win to CRM close (won and lost)",
    "first_win",
    lag,
    projectOpportunity,
    "days",
    lag.length ? sum(lag, (row) => row.lagDays ?? 0) / lag.length : null,
  );
  add(
    "effort",
    "Recorded SE effort",
    "work_date",
    effort,
    projectEffort,
    "minutes",
    sum(effort, ({ entry }) => entry.minutes),
  );
  return result;
}

const comparisonMetrics: readonly ReportMetricId[] = [
  "planned",
  "active",
  "on_hold",
  "unassigned",
  "at_risk",
  "complete",
  "closures",
  "technical_rate",
  "technical_win",
  "technical_loss",
  "inconclusive",
  "cancelled",
  "duration",
  "environments",
  "commercial",
  "conversion",
  "won",
  "lost",
  "pending",
  "effort",
];

function labels(data: ReportingData, group: ReportGroup, id: string) {
  if (id === restrictedPovBucket) return "POV no longer in scope";
  if (id === "~")
    return group === "se" ? "Unassigned / no SE credit" : "Unmapped";
  switch (group) {
    case "team":
      return data.teams.get(id) ?? id;
    case "manager":
    case "se":
      return data.people.get(id) ?? id;
    case "product":
      return data.products.get(id) ?? id;
    case "type":
      return reportTypeLabels[id as keyof typeof reportTypeLabels] ?? id;
    case "pov":
      return data.povs.find((pov) => pov.id === id)?.name ?? id;
    default:
      return id;
  }
}

function sortedOptions(options: ReportOption[]) {
  return options.sort(
    (one, two) =>
      one.label.localeCompare(two.label) || one.id.localeCompare(two.id),
  );
}

const cascade: Partial<Record<ReportDimension, readonly ReportDimension[]>> = {
  country: ["geo"],
  usMajorArea: ["geo", "country"],
  team: ["geo", "country", "usMajorArea", "manager"],
  manager: ["geo", "country", "usMajorArea"],
  se: ["geo", "country", "usMajorArea", "team", "manager"],
};

export function createReporting(
  store: ReportingStore,
  readOperations?: () => ReportingOperationsReader,
) {
  return {
    query(actor: Actor, query: ReportingQuery): ReportResponse | undefined {
      const { group, filters } = query;
      const data = store.read();
      const readAccess = (pov: ReportingPov) =>
        povReadAccess(actor, {
          primeSeId: pov.primeSeId,
          teamId: pov.teamId,
          contributorIds: pov.contributorIds,
          closed: pov.lifecycle === "closed",
          everAssigned: pov.everAssigned,
        });
      const scope = {
        live: (pov: ReportingPov) => readAccess(pov) === "full",
        effortContext: (pov: ReportingPov) => readAccess(pov) !== "none",
        captured: (teamId: string | null, seId: string | null) =>
          canReadCapturedAttribution(actor, { teamId, seId }),
      };
      const cohorts = buildReportCohorts(
        data,
        {
          ...scope,
          operations:
            readOperations?.() ??
            (() => ({ atRisk: null, reconciliation: null, complete: null })),
        },
        filters,
      );
      const metrics = reportMetrics(cohorts, data);
      const buckets = groupReportCohorts(cohorts, group, filters.product);
      const metricSet = (id: string) =>
        reportMetrics(buckets.get(id) ?? cohorts, data);
      const bucketLabel = (id: string) => labels(data, group, id);
      if (query.bucket !== undefined && !buckets.has(query.bucket)) return;
      const chosen = query.metric
        ? (query.bucket === undefined ? metrics : metricSet(query.bucket)).get(
            query.metric,
          )
        : undefined;
      const choiceProjections = new Map<string, ReportCohorts>();
      const choices = Object.fromEntries(
        reportMultiselects.map((dimension) => {
          const parents = cascade[dimension] ?? [];
          const key = parents.join(",");
          let candidates = choiceProjections.get(key);
          if (!candidates) {
            candidates = buildReportCohorts(
              data,
              {
                ...scope,
                operations: () => ({
                  atRisk: null,
                  reconciliation: null,
                  complete: null,
                }),
              },
              Object.fromEntries(
                parents.map((parent) => [parent, filters[parent]]),
              ),
            );
            choiceProjections.set(key, candidates);
          }
          const options = [...groupReportCohorts(candidates, dimension).keys()]
            .filter((id) => id !== "~")
            .map((id) => ({ id, label: labels(data, dimension, id) }));
          return [dimension, sortedOptions(options)];
        }),
      ) as ReportChoices;
      const groupOptions = sortedOptions(
        [...buckets.keys()].map((id) => ({ id, label: bucketLabel(id) })),
      );
      if (group === "month") groupOptions.reverse();
      return {
        group,
        filters,
        choices,
        attention: cohorts.current
          .filter(
            ({ pov, operations }) =>
              pov.lifecycle === "active" && operations.atRisk === true,
          )
          .sort(
            (a, b) =>
              a.pov.name.localeCompare(b.pov.name) ||
              a.pov.id.localeCompare(b.pov.id),
          )
          .slice(0, 5)
          .map(({ pov, opportunity, seId, teamId }) => ({
            id: pov.id,
            name: pov.name,
            account: opportunity.accountName,
            se: seId ? (data.people.get(seId) ?? null) : null,
            team: teamId ? (data.teams.get(teamId) ?? null) : null,
          })),
        metrics: [...metrics.values()].map(({ metric }) => metric),
        breakdown: groupOptions.map(({ id, label }) => {
          const set = metricSet(id);
          return {
            id,
            label,
            metrics: comparisonMetrics.flatMap((metricId) => {
              const metric = set.get(metricId)?.metric;
              return metric && (group !== "month" || metric.basis !== "current")
                ? [metric]
                : [];
            }),
          };
        }),
        drilldown: chosen
          ? {
              metric: chosen.metric,
              bucket:
                query.bucket === undefined
                  ? null
                  : { id: query.bucket, label: bucketLabel(query.bucket) },
              rows: chosen.rows(),
            }
          : null,
      };
    },
  };
}
