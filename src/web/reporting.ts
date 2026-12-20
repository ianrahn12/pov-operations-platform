import { type Request, Router } from "express";
import type {
  createReporting,
  ReportingQuery,
} from "../application/reporting.ts";
import type { Actor } from "../authorization/policy.ts";
import {
  reportGroups,
  reportMetricIds,
  reportMultiselects,
  type ReportFilters,
  type ReportGroup,
} from "../contracts/reporting.ts";
import { isCalendarDate } from "../domain/reporting-cohorts.ts";

class ReportingInputError extends Error {}

function parseQuery(request: Request): ReportingQuery {
  const params = new URL(request.originalUrl, "http://localhost").searchParams;
  const one = (name: string) => {
    const values = params.getAll(name);
    if (values.length > 1 || (values[0]?.length ?? 0) > 128)
      throw new ReportingInputError(name);
    return values[0] || undefined;
  };
  const filters: ReportFilters = {};
  for (const key of reportMultiselects) {
    const values = params.getAll(key).filter((value) => value !== "");
    if (
      values.length > 100 ||
      values.some((value) => !value.trim() || value.length > 128)
    )
      throw new ReportingInputError(key);
    if (values.length) filters[key] = [...new Set(values)];
  }
  const from = one("from");
  const to = one("to");
  if (
    (from && !isCalendarDate(from)) ||
    (to && !isCalendarDate(to)) ||
    (from && to && from > to)
  )
    throw new ReportingInputError("date");
  if (from) filters.from = from;
  if (to) filters.to = to;
  const group = one("group") ?? "team";
  if (!reportGroups.some((value) => value === group))
    throw new ReportingInputError("group");
  const metric = one("metric");
  const metricId = reportMetricIds.find((value) => value === metric);
  const bucket = one("bucket");
  if ((metric && !metricId) || (bucket !== undefined && !metricId))
    throw new ReportingInputError("metric");
  return { filters, group: group as ReportGroup, metric: metricId, bucket };
}

export function reportingRouter(
  reporting: ReturnType<typeof createReporting>,
  actorFor: (request: Request) => Actor | undefined,
) {
  const router = Router();
  router.get("/reporting", (request, response) => {
    response.set("Cache-Control", "no-store");
    const actor = actorFor(request);
    if (!actor) {
      response.status(401).json({ error: "persona_required" });
      return;
    }
    try {
      const report = reporting.query(actor, parseQuery(request));
      if (!report) {
        response.status(404).json({ error: "report_cohort_unavailable" });
        return;
      }
      response.json(report);
    } catch (error) {
      if (error instanceof ReportingInputError)
        response.status(400).json({ error: "invalid_report_filters" });
      else response.status(500).json({ error: "reporting_unavailable" });
    }
  });
  return router;
}
