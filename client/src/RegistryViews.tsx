import { useState } from "react";
import type { Health, RiskRoute } from "../../src/contracts/pov.ts";
import type {
  OperationsWorkspace,
  RegistryEffort,
  RegistryNotification,
  RegistryRow,
  RegistrySettings,
} from "../../src/contracts/registry.ts";
import { alertReasonLabel } from "./alert-labels.ts";
import { api, Loaded, useAction, useApi } from "./workspace-api.tsx";
import { filterWorkspaceRows } from "./workspace-filters.ts";

export const povLink = (id: string) => `/povs/${encodeURIComponent(id)}`;
export const lifecycle = {
  planned: "Planned",
  active: "Active",
  on_hold: "On Hold",
  closed: "Closed",
};
const healthNames: Record<Health, string> = {
  at_risk: "At risk",
  needs_attention: "Needs attention",
  on_track: "On track",
  not_assessed: "Not assessed",
};
export function HealthBadge({ value }: { value: Health }) {
  return (
    <span className="registry-health" data-health={value}>
      {healthNames[value]}
    </span>
  );
}

export function RegistryTable({ rows }: { rows: RegistryRow[] }) {
  if (!rows.length) return <p>No POVs match this view.</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {[
              "POV",
              "Type / Products",
              "Lifecycle / Health",
              "Primary SE / Responsible team",
              "Target",
              "Reconciliation",
            ].map((title) => (
              <th key={title} scope="col">
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.povId}>
              <td>
                <a href={povLink(row.povId)}>{row.name}</a>
                <br />
                <small>{row.accountName}</small>
              </td>
              <td>
                {row.type === "traditional" ? "Traditional" : "Lab-based"}
                <br />
                <small>{row.productNames.join(", ")}</small>
              </td>
              <td>
                {lifecycle[row.lifecycle]}
                <br />
                <HealthBadge value={row.health} />
              </td>
              <td>
                {row.primeSeName ?? "Unassigned"}
                <br />
                <small>{row.teamName ?? "Unassigned"}</small>
              </td>
              <td>{row.targetCompletionOn ?? "Not set"}</td>
              <td>{row.reconciliation ?? "Not available"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function FilteredRegistry({
  rows,
  relationships,
}: {
  rows: RegistryRow[];
  relationships: Pick<OperationsWorkspace, "owned" | "collaborating">;
}) {
  const params = new URLSearchParams(window.location.search);
  const [query, setQuery] = useState(params.get("q") ?? "");
  const [status, setStatus] = useState(params.get("lifecycle") ?? "");
  const [type, setType] = useState(params.get("type") ?? "");
  const [health, setHealth] = useState(params.get("health") ?? "");
  const [view, setView] = useState(params.get("view") ?? "");
  function update(key: string, value: string, setter: (value: string) => void) {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    window.history.replaceState(null, "", url);
    setter(value);
  }
  const visible = filterWorkspaceRows(rows, relationships, {
    query,
    lifecycle: status,
    type,
    health,
    view,
  });
  return (
    <>
      <div className="registry-controls">
        <label>
          View
          <select
            value={view}
            onChange={(event) => update("view", event.target.value, setView)}
          >
            <option value="">All POVs in my scope</option>
            <option value="primary">Primary SE</option>
            <option value="contributor">Contributor</option>
          </select>
        </label>
        <label>
          Search POVs
          <input
            type="search"
            value={query}
            onChange={(event) => update("q", event.target.value, setQuery)}
          />
        </label>
        <label>
          Lifecycle
          <select
            value={status}
            onChange={(event) =>
              update("lifecycle", event.target.value, setStatus)
            }
          >
            <option value="">All lifecycles</option>
            {Object.entries(lifecycle).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Type
          <select
            value={type}
            onChange={(event) => update("type", event.target.value, setType)}
          >
            <option value="">All types</option>
            <option value="traditional">Traditional</option>
            <option value="labs">Lab-based</option>
          </select>
        </label>
        <label>
          Health
          <select
            value={health}
            onChange={(event) =>
              update("health", event.target.value, setHealth)
            }
          >
            <option value="">All health states</option>
            {Object.entries(healthNames).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <a href={window.location.pathname}>Clear filters</a>
      </div>
      <p role="status" className="muted">
        {visible.length} of {rows.length} POVs in your scope
      </p>
      {rows.length ? (
        <RegistryTable rows={visible} />
      ) : (
        <p>No POVs are available in your scope.</p>
      )}
    </>
  );
}

type EffortRow = Omit<RegistryEffort, "povId"> & {
  povId: string | null;
  povName?: string;
};
export function EffortTable({ rows }: { rows: EffortRow[] }) {
  const [date, setDate] = useState("");
  const visible = date
    ? rows.filter(({ workDate }) => workDate === date)
    : rows;
  return (
    rows.length > 0 && (
      <>
        <label>
          Filter effort by work date
          <input
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
        {visible.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Work date</th>
                  <th scope="col">SE</th>
                  <th scope="col">Captured team</th>
                  <th scope="col">Minutes</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      {entry.workDate}
                      {entry.povName && (
                        <>
                          <br />
                          {entry.povId ? (
                            <a href={povLink(entry.povId)}>{entry.povName}</a>
                          ) : (
                            "Historical entry"
                          )}
                        </>
                      )}
                    </td>
                    <td>{entry.seName}</td>
                    <td>{entry.teamName ?? "Unmapped"}</td>
                    <td>{entry.minutes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>No effort entries for that work date.</p>
        )}
      </>
    )
  );
}

function AlertCard({
  alert,
  update,
}: {
  alert: RegistryNotification;
  update: (alerts: RegistryNotification[]) => void;
}) {
  const action = useAction();
  function change(change: "acknowledge" | "resolve") {
    action.submit(async () => {
      update(
        await api<RegistryNotification[]>(
          `/notifications/${encodeURIComponent(alert.id)}`,
          undefined,
          { method: "PUT", body: { action: change } },
        ),
      );
      return change === "acknowledge"
        ? "Notification acknowledged."
        : "Notification resolved.";
    });
  }
  return (
    <li className="registry-alert">
      <strong>
        {alert.severity === "high" ? "High" : "Medium"} ·{" "}
        {alert.resolvedAt
          ? "Resolved"
          : alert.acknowledgedAt
            ? "Acknowledged"
            : "Open"}
      </strong>
      <p>{alertReasonLabel(alert.reason)}</p>
      <p>
        {alert.owner}
        {alert.target && (
          <>
            {" "}
            · <a href={alert.target.href}>{alert.target.label}</a>
          </>
        )}
      </p>
      {alert.resolutionReason && <p>{alert.resolutionReason}</p>}
      {alert.canAct && (
        <div className="registry-controls">
          {!alert.acknowledgedAt && (
            <button
              type="button"
              disabled={action.busy}
              onClick={() => change("acknowledge")}
            >
              Acknowledge
            </button>
          )}
          <button
            type="button"
            disabled={action.busy}
            onClick={() => change("resolve")}
          >
            Resolve
          </button>
        </div>
      )}
      {action.notice}
    </li>
  );
}

export function NotificationsPage() {
  const [state, setState] = useApi<RegistryNotification[]>("/notifications");
  return (
    <>
      <h1>Notifications</h1>
      <section aria-label="Priority alerts">
        <Loaded state={state}>
          {(alerts) =>
            alerts.length ? (
              <ul className="registry-alerts">
                {alerts.map((alert) => (
                  <AlertCard
                    key={alert.id}
                    alert={alert}
                    update={(value) => setState({ value })}
                  />
                ))}
              </ul>
            ) : (
              <p>No notifications in your scope.</p>
            )
          }
        </Loaded>
      </section>
    </>
  );
}

export function OperationsPage() {
  const [state] = useApi<OperationsWorkspace>("/workspaces/team");
  return (
    <>
      <h1>Team workspace</h1>
      <Loaded state={state}>
        {(data) => (
          <>
            <section>
              <h2>Current team workload</h2>
              <RegistryTable
                rows={data.team.filter(
                  ({ lifecycle }) => lifecycle !== "closed",
                )}
              />
              <p>
                <a href="/my-workspace?lifecycle=closed">Review closed POVs</a>
              </p>
            </section>
            <WorkspaceActivity data={data} kind="team" />
          </>
        )}
      </Loaded>
    </>
  );
}

export function WorkspaceActivity({
  data,
  kind,
}: {
  data: OperationsWorkspace;
  kind: "my" | "team";
}) {
  return (
    <>
      <section>
        <h2>{kind === "my" ? "My effort" : "Recorded team effort"}</h2>
        {data.effort.length ? (
          <EffortTable rows={data.effort} />
        ) : (
          <p>No effort has been recorded in this scope.</p>
        )}
      </section>
      <section>
        <h2>Priority notifications</h2>
        {data.notifications.every((alert) => alert.resolvedAt) ? (
          <p>No open notifications in your scope.</p>
        ) : (
          <ul>
            {data.notifications
              .filter((alert) => !alert.resolvedAt)
              .slice(0, 5)
              .map((alert) => (
                <li key={alert.id}>
                  {alertReasonLabel(alert.reason)}{" "}
                  {alert.target && (
                    <a href={alert.target.href}>{alert.target.label}</a>
                  )}
                </li>
              ))}
          </ul>
        )}
        <a href="/notifications">Open notifications</a>
      </section>
    </>
  );
}

const ruleNames: Record<string, string> = {
  overdue: "Overdue target",
  manual_risk: "Manual escalation",
  missing_criteria: "Missing success criteria",
  unassigned: "Unassigned primary SE",
  due_soon: "Upcoming target (weekdays)",
  inactive: "No recent update (days)",
  missing_source: "Missing or unmatched source",
  commercial_followup: "Open sales follow-up (days)",
};
const routeNames: Record<RiskRoute, string> = {
  prime_se: "Primary SE",
  manager: "Manager",
  team_queue: "Team queue",
  admin_queue: "Administration queue",
};
export function RiskRuleSettings({
  data,
  update,
}: {
  data: RegistrySettings;
  update: (data: RegistrySettings) => void;
}) {
  const action = useAction();
  return (
    <section aria-label="Risk rules">
      <h2>Risk and notification rules</h2>
      {data.riskRules.map((rule) => (
        <details key={rule.id}>
          <summary>
            {ruleNames[rule.id]} · {rule.enabled ? "Enabled" : "Disabled"}
          </summary>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const values = new FormData(event.currentTarget);
              action.submit(async () => {
                update(
                  await api<RegistrySettings>(
                    `/settings/risk-rules/${rule.id}`,
                    undefined,
                    {
                      method: "PUT",
                      body: {
                        enabled: values.has("enabled"),
                        severity: values.get("severity"),
                        threshold:
                          rule.threshold === null
                            ? null
                            : Number(values.get("threshold")),
                        routing: values.getAll("routing"),
                      },
                    },
                  ),
                );
                return "Risk rule saved.";
              });
            }}
          >
            <label>
              <span>
                <input
                  type="checkbox"
                  name="enabled"
                  defaultChecked={rule.enabled}
                />{" "}
                Enabled
              </span>
            </label>
            <label>
              Severity
              <select name="severity" defaultValue={rule.severity}>
                <option value="high">High</option>
                <option value="medium">Medium</option>
              </select>
            </label>
            {rule.threshold !== null && (
              <label>
                Threshold
                <input
                  type="number"
                  min="0"
                  step="1"
                  name="threshold"
                  defaultValue={rule.threshold}
                  required
                />
              </label>
            )}
            <fieldset>
              <legend>Routing</legend>
              {Object.entries(routeNames).map(([key, name]) => (
                <label key={key}>
                  <span>
                    <input
                      type="checkbox"
                      name="routing"
                      value={key}
                      defaultChecked={rule.routing.includes(key as RiskRoute)}
                    />{" "}
                    {name}
                  </span>
                </label>
              ))}
            </fieldset>
            <button type="submit" disabled={action.busy}>
              Save risk rule
            </button>
          </form>
        </details>
      ))}
      {action.notice}
    </section>
  );
}
