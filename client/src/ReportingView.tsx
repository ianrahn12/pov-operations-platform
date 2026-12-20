import { useEffect, useState } from "react";
import {
  reportDimensionLabels,
  reportGroups,
  reportMultiselects,
  reportTypeLabels,
  type ReportGroup,
  type ReportMetric,
  type ReportMetricId,
  type ReportResponse,
  type ReportDimension,
} from "../../src/contracts/reporting.ts";
import { api, ApiError } from "./workspace-api.tsx";
import {
  appliedReportSelections,
  reportFilterChoices,
} from "./report-filter-options.ts";
import "./reporting.css";

const basis: Record<ReportMetric["basis"], string> = {
  current: "Current snapshot · date range does not apply",
  completion: "Actual completion date · frozen SE and team",
  first_win:
    "Opportunity’s first recorded Technical Win date · current CRM outcome",
  work_date: "Work date · recorded contributor and team",
};
const groupLabels: Record<ReportGroup, string> = {
  ...reportDimensionLabels,
  month: "Month",
  pov: "POV",
};
const states = {
  planned: "Planned",
  active: "Active",
  on_hold: "On Hold",
  closed: "Closed",
};
const outcomes = {
  technical_win: "Technical Win",
  technical_loss: "Technical Loss",
  inconclusive: "Inconclusive",
  cancelled: "Cancelled",
};
const commercial = {
  won: "Closed Won",
  lost: "Closed Lost",
  pending: "Pending",
};

const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});
const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

function display(metric: ReportMetric): string {
  if (metric.value === null) return "N/A";
  switch (metric.unit) {
    case "percent":
      return percent.format(metric.value);
    case "cents":
      return dollars.format(metric.value / 100);
    case "days":
      return `${number.format(metric.value)} days`;
    case "minutes":
      return `${number.format(metric.value / 60)} hours`;
    default:
      return number.format(metric.value);
  }
}

function reportHref(metric?: ReportMetricId, bucket?: string) {
  const params = new URLSearchParams(window.location.search);
  params.delete("metric");
  params.delete("bucket");
  if (metric) params.set("metric", metric);
  if (bucket !== undefined) params.set("bucket", bucket);
  const search = params.toString();
  return `${window.location.pathname}${search ? `?${search}` : ""}${metric ? "#report-details" : ""}`;
}

function DimensionFilter({
  report,
  dimension,
}: {
  report: ReportResponse;
  dimension: ReportDimension;
}) {
  const [selected, setSelected] = useState(report.filters[dimension] ?? []);
  const choices = reportFilterChoices(report.choices[dimension], selected);
  const label = reportDimensionLabels[dimension];
  const summary =
    selected.length === 1
      ? choices.find(({ id }) => id === selected[0])?.label
      : selected.length
        ? `${selected.length} selected`
        : "All";
  return (
    <fieldset className="report-choice">
      <legend>{label}</legend>
      <details>
        <summary aria-label={`${label}: ${summary}`}>{summary}</summary>
        <div className="report-options">
          {choices.length ? (
            choices.map(({ id, label: option }) => (
              <label key={id}>
                <input
                  type="checkbox"
                  name={dimension}
                  value={id}
                  checked={selected.includes(id)}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setSelected((values) =>
                      checked
                        ? [...values, id]
                        : values.filter((value) => value !== id),
                    );
                  }}
                />
                {option}
              </label>
            ))
          ) : (
            <p>No options in scope.</p>
          )}
          {selected.length > 0 && (
            <button
              type="button"
              aria-label={`Clear ${label.toLowerCase()} selections`}
              onClick={() => setSelected([])}
            >
              Clear selections
            </button>
          )}
        </div>
      </details>
    </fieldset>
  );
}

function FilterForm({ report }: { report: ReportResponse }) {
  return (
    <form
      className="report-filters"
      method="get"
      action={window.location.pathname}
      aria-label="Report filters"
    >
      <div className="report-filter-grid">
        <label>
          From{" "}
          <input type="date" name="from" defaultValue={report.filters.from} />
        </label>
        <label>
          Through{" "}
          <input type="date" name="to" defaultValue={report.filters.to} />
        </label>
        {reportMultiselects.map((dimension) => (
          <DimensionFilter
            key={dimension}
            dimension={dimension}
            report={report}
          />
        ))}
        <label>
          Compare by
          <select name="group" defaultValue={report.group}>
            {reportGroups.map((id) => (
              <option key={id} value={id}>
                {groupLabels[id]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="report-note">
        Leave a filter unselected to include all options. Apply organization
        filters to update the available options.
      </p>
      <div className="report-actions">
        <button type="submit">Apply filters</button>
        <a href={window.location.pathname}>Clear filters</a>
      </div>
    </form>
  );
}

function MetricCards({ metrics }: { metrics: ReportMetric[] }) {
  return (
    <ul className="report-metrics">
      {metrics.map((metric) => (
        <li key={metric.id}>
          <a
            href={reportHref(metric.id)}
            aria-label={`Drill down: ${metric.label}, ${display(metric)}`}
          >
            <span>{metric.label}</span>
            <strong>{display(metric)}</strong>
            {metric.numerator !== undefined && (
              <small>
                {metric.numerator} of {metric.cohortSize}
              </small>
            )}
          </a>
        </li>
      ))}
    </ul>
  );
}

function Breakdown({ report }: { report: ReportResponse }) {
  if (!report.breakdown.length)
    return <p>No rows match this comparison and scope.</p>;
  return (
    <div className="report-breakdown">
      {report.breakdown.map((bucket) => (
        <details key={bucket.id}>
          <summary>{bucket.label}</summary>
          <ul>
            {bucket.metrics.map((metric) => (
              <li key={metric.id}>
                <a href={reportHref(metric.id, bucket.id)}>
                  {metric.label}: {display(metric)}
                </a>
              </li>
            ))}
          </ul>
        </details>
      ))}
    </div>
  );
}

function Drilldown({
  drill,
}: {
  drill: NonNullable<ReportResponse["drilldown"]>;
}) {
  const { metric, rows } = drill;
  return (
    <section aria-labelledby="report-details">
      <h2 id="report-details" tabIndex={-1}>
        {metric.label}
        {drill.bucket && ` · ${drill.bucket.label}`}
      </h2>
      <p>{basis[metric.basis]}.</p>
      <p>
        <strong>{display(metric)}</strong> · {metric.cohortSize}{" "}
        {metric.cohortSize === 1 ? "record" : "records"}
        {metric.numerator !== undefined &&
          ` · ${metric.numerator} of ${metric.cohortSize}`}
      </p>
      <a href={reportHref()}>Close drill-down</a>
      {!rows.length ? (
        <p>No records match these filters.</p>
      ) : (
        <ul className="report-rows">
          {rows.map((row) => {
            switch (row.kind) {
              case "pov":
                return (
                  <li key={row.id}>
                    {row.lifecycle === "closed" ? (
                      <strong>{row.name}</strong>
                    ) : (
                      <a href={`/povs/${encodeURIComponent(row.id)}`}>
                        {row.name}
                      </a>
                    )}
                    <p>
                      {reportTypeLabels[row.type]} · {states[row.lifecycle]} ·{" "}
                      {row.se ?? "Unassigned"} · {row.team ?? "Unmapped team"}
                    </p>
                    <small>
                      {row.environmentCount} linked environments ·{" "}
                      {row.atRisk === null
                        ? "Risk not assessed"
                        : row.atRisk
                          ? "At risk"
                          : "Not at risk"}{" "}
                      ·{" "}
                      {row.reconciliation
                        ? `Reconciliation: ${row.reconciliation}`
                        : "Reconciliation not assessed"}{" "}
                      ·{" "}
                      {row.complete === null
                        ? "Completeness not assessed"
                        : row.complete
                          ? "Complete"
                          : "Incomplete"}
                    </small>
                  </li>
                );
              case "closure":
                return (
                  <li key={row.id}>
                    <strong>{row.name}</strong>
                    <p>
                      {outcomes[row.outcome]} · {row.completedOn} ·{" "}
                      {row.se ?? "No SE credit"} · {row.team ?? "Unmapped team"}
                    </p>
                    <small>
                      {reportTypeLabels[row.type]} ·{" "}
                      {row.durationDays === null
                        ? "Duration unavailable"
                        : `${row.durationDays} calendar days`}
                    </small>
                  </li>
                );
              case "opportunity":
                return (
                  <li key={row.id}>
                    <strong>{row.name}</strong>
                    <p>
                      {row.account} ·{" "}
                      {row.outcome
                        ? commercial[row.outcome]
                        : "CRM outcome unknown"}{" "}
                      ·{" "}
                      {row.valueCents === null
                        ? "Value unavailable"
                        : dollars.format(row.valueCents / 100)}
                    </p>
                    {row.firstWinOn && (
                      <p>
                        First recorded Technical Win: {row.firstWinOn}
                        {row.lagDays === null
                          ? ""
                          : ` · ${row.lagDays} calendar days to CRM close`}
                      </p>
                    )}
                    {row.closedWonCents !== null && (
                      <p>
                        Recorded closed-won value:{" "}
                        {dollars.format(row.closedWonCents / 100)}
                      </p>
                    )}
                    <small>
                      {row.basis === "first_win"
                        ? "In-scope Technical Wins"
                        : "In-scope active POVs"}
                      : {row.povs.map(({ name }) => name).join(", ")}
                    </small>
                  </li>
                );
              case "effort":
                return (
                  <li key={row.id}>
                    <strong>{row.pov?.name ?? "POV no longer in scope"}</strong>
                    <p>
                      {row.workDate} · {number.format(row.minutes / 60)} hours ·{" "}
                      {row.se ?? "Unknown SE"} ·{" "}
                      {row.team ?? "Unmapped contributor team"}
                    </p>
                    <small>
                      {reportTypeLabels[row.type]} · Entry {row.id}
                    </small>
                  </li>
                );
              default:
                return null;
            }
          })}
        </ul>
      )}
    </section>
  );
}

type RequestState =
  | { kind: "ready"; report: ReportResponse }
  | { kind: "error"; message: string };

function LoadedReport({ report }: { report: ReportResponse }) {
  const applied = appliedReportSelections(report);
  const [filtersOpen, setFiltersOpen] = useState(applied > 0);
  useEffect(() => {
    if (report.drilldown) document.getElementById("report-details")?.focus();
  }, [report.drilldown]);

  return (
    <>
      <div className="report-filter-bar">
        <details
          className="workspace-disclosure report-filter-disclosure"
          open={filtersOpen}
          onToggle={(event) => setFiltersOpen(event.currentTarget.open)}
        >
          <summary>Filters{applied > 0 && ` (${applied} applied)`}</summary>
          <FilterForm report={report} />
        </details>
        {applied > 0 && <a href={window.location.pathname}>Clear filters</a>}
      </div>
      {report.drilldown && <Drilldown drill={report.drilldown} />}
      {(["current", "completion", "first_win", "work_date"] as const).map(
        (dateBasis, index) => (
          <section key={dateBasis} aria-labelledby={`metrics-${dateBasis}`}>
            <h2 id={`metrics-${dateBasis}`}>
              {
                [
                  "Current operations",
                  "Technical performance",
                  "Commercial outcomes",
                  "SE effort",
                ][index]
              }
            </h2>
            <p className="report-note">{basis[dateBasis]}.</p>
            <MetricCards
              metrics={report.metrics.filter(
                (metric) => metric.basis === dateBasis,
              )}
            />
          </section>
        ),
      )}
      <section aria-labelledby="report-breakdown-heading">
        <h2 id="report-breakdown-heading">
          Compare by {groupLabels[report.group].toLowerCase()}
        </h2>
        {report.group === "product" && (
          <p className="report-note">
            Product slices are non-additive. A record can appear in more than
            one product; combined totals count it once.
          </p>
        )}
        {report.group === "month" && (
          <p className="report-note">
            Monthly comparisons use each dated metric’s own date basis. Current
            inventory has no month.
          </p>
        )}
        <Breakdown report={report} />
      </section>
    </>
  );
}

export function ReportingView() {
  const [state, setState] = useState<RequestState>();
  useEffect(() => {
    const controller = new AbortController();
    void api<ReportResponse>(
      `/reporting${window.location.search}`,
      controller.signal,
    )
      .then((report) => {
        if (!controller.signal.aborted) setState({ kind: "ready", report });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const messages: Record<number, string> = {
          400: "These filters are invalid. Clear filters to start again.",
          401: "Choose a view before opening reports.",
          404: "This cohort is no longer available in your scope.",
        };
        setState({
          kind: "error",
          message:
            (error instanceof ApiError ? messages[error.status] : undefined) ??
            "Could not load reporting data. Try refreshing the page.",
        });
      });
    return () => controller.abort();
  }, []);

  return (
    <div className="reporting">
      <h1>Reporting</h1>
      <p className="intro">
        Workload, Technical Wins, commercial outcomes and effort in your scope.
      </p>
      {!state && <p role="status">Loading reporting data…</p>}
      {state?.kind === "error" && (
        <div>
          <p role="alert">{state.message}</p>
          <a href={window.location.pathname}>Clear filters</a>
        </div>
      )}
      {state?.kind === "ready" && <LoadedReport report={state.report} />}
    </div>
  );
}
