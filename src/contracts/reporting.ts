import type {
  ClosureOutcome,
  PovLifecycle,
  PovType,
  ReconciliationStatus,
} from "./pov.ts";
import type { CommercialOutcome } from "./sources.ts";

export const reportMultiselects = [
  "geo",
  "country",
  "usMajorArea",
  "team",
  "manager",
  "se",
  "product",
  "type",
] as const;
export type ReportDimension = (typeof reportMultiselects)[number];
export type ReportFilters = Partial<Record<ReportDimension, string[]>> & {
  from?: string;
  to?: string;
};

export const reportGroups = [
  "geo",
  "country",
  "usMajorArea",
  "team",
  "manager",
  "se",
  "product",
  "type",
  "pov",
  "month",
] as const;
export type ReportGroup = (typeof reportGroups)[number];

export type ReportOption = { id: string; label: string };
export type ReportChoices = Record<ReportDimension, ReportOption[]>;

export const reportMetricIds = [
  "open",
  "planned",
  "active",
  "on_hold",
  "unassigned",
  "active_value",
  "at_risk",
  "complete",
  "environments",
  "closures",
  "technical_rate",
  "technical_win",
  "technical_loss",
  "inconclusive",
  "cancelled",
  "duration",
  "commercial",
  "conversion",
  "won",
  "lost",
  "pending",
  "unknown",
  "technical_value",
  "won_value",
  "close_lag",
  "effort",
] as const;
export type ReportMetricId = (typeof reportMetricIds)[number];

export type ReportMetric = {
  id: ReportMetricId;
  label: string;
  unit: "count" | "percent" | "days" | "cents" | "minutes";
  value: number | null;
  cohortSize: number;
  numerator?: number;
  basis: "current" | "completion" | "first_win" | "work_date";
};

type Attribution = { se: string | null; team: string | null };
export type ReportPovRow = Attribution & {
  kind: "pov";
  id: string;
  name: string;
  type: PovType;
  lifecycle: PovLifecycle;
  environmentCount: number;
  atRisk: boolean | null;
  reconciliation: ReconciliationStatus | null;
  complete: boolean | null;
};
export type ReportClosureRow = Attribution & {
  kind: "closure";
  id: string;
  name: string;
  type: PovType;
  completedOn: string;
  outcome: ClosureOutcome;
  durationDays: number | null;
};
export type ReportOpportunityRow = {
  kind: "opportunity";
  id: string;
  account: string;
  name: string;
  valueCents: number | null;
  basis: "active" | "first_win";
  firstWinOn: string | null;
  outcome: CommercialOutcome | null;
  closedWonCents: number | null;
  lagDays: number | null;
  povs: { id: string; name: string }[];
};
export type ReportEffortRow = Attribution & {
  kind: "effort";
  id: string;
  pov: { id: string; name: string } | null;
  type: PovType;
  workDate: string;
  minutes: number;
};
export type ReportRow =
  ReportPovRow | ReportClosureRow | ReportOpportunityRow | ReportEffortRow;

export type ReportBreakdown = {
  id: string;
  label: string;
  metrics: ReportMetric[];
};
export type ReportResponse = {
  attention: {
    id: string;
    name: string;
    account: string;
    se: string | null;
    team: string | null;
  }[];
  filters: ReportFilters;
  choices: ReportChoices;
  metrics: ReportMetric[];
  group: ReportGroup;
  breakdown: ReportBreakdown[];
  drilldown: {
    metric: ReportMetric;
    bucket: ReportOption | null;
    rows: ReportRow[];
  } | null;
};

export const reportDimensionLabels: Record<ReportDimension, string> = {
  geo: "Geography",
  country: "Country",
  usMajorArea: "US major area",
  team: "Team",
  manager: "Manager",
  se: "SE",
  product: "Product",
  type: "POV type",
};
export const reportTypeLabels: Record<PovType, string> = {
  traditional: "Traditional",
  labs: "Lab-based",
};
