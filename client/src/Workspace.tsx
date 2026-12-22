import { type FormEvent, useEffect, useState } from "react";
import type { ClosureOutcome } from "../../src/contracts/pov.ts";
import type {
  OperationsWorkspace,
  PovDetail,
  RegistryIndex,
  RegistrySettings,
} from "../../src/contracts/registry.ts";
import type {
  PersonaSession,
  PersonaSummary,
} from "../../src/contracts/session.ts";
import { api, Loaded, useAction, useApi } from "./workspace-api.tsx";
import { Activity, Effort, Execution, Staffing } from "./PovOperations.tsx";
import { ReportingView } from "./ReportingView.tsx";
import {
  PovSourcesPanel,
  SourcesIntegrationsPage,
  SourceWorkspaceReset,
} from "./Sources.tsx";
import {
  FilteredRegistry,
  NotificationsPage,
  OperationsPage,
  povLink,
  RiskRuleSettings,
  ruleNames,
  WorkspaceActivity,
} from "./RegistryViews.tsx";
import { StatusBadge } from "./StatusBadge.tsx";
import { currency, date } from "./format.ts";
import { alertReasonLabel } from "./alert-labels.ts";
import { entryDestination, roleLandingPath } from "./role-landing.ts";

const outcomes: Record<ClosureOutcome, string> = {
  technical_win: "Technical Win",
  technical_loss: "Technical Loss",
  inconclusive: "Inconclusive",
  cancelled: "Cancelled",
};
function Registration({ index }: { index: RegistryIndex }) {
  const [opportunityId, setOpportunityId] = useState(
    index.registrationOpportunities[0]?.id ?? "",
  );
  const action = useAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    action.submit(async () => {
      const result = await api<{ povId: string; canView: boolean }>(
        "/povs",
        undefined,
        { method: "POST", body: values },
      );
      if (result.canView) {
        window.location.assign(povLink(result.povId));
        return;
      }
      form.reset();
      return "Planned POV registered. Your manager can review its staffing.";
    });
  }
  const existing = index.rows.filter((row) => row.id === opportunityId);
  return (
    <section aria-labelledby="register-heading">
      <details className="workspace-disclosure">
        <summary id="register-heading">Register a POV</summary>
        <form onSubmit={submit}>
          <label>
            Opportunity{" "}
            <select
              name="opportunityId"
              value={opportunityId}
              onChange={(event) => setOpportunityId(event.target.value)}
            >
              {index.registrationOpportunities.map((opp) => (
                <option key={opp.id} value={opp.id}>
                  {opp.accountName} / {opp.opportunityName}
                </option>
              ))}
            </select>
          </label>
          <p>
            {existing.length
              ? "POVs you can see on this opportunity:"
              : "No POVs in your current scope on this opportunity."}
          </p>
          {existing.length > 0 && (
            <ul>
              {existing.map((row) => (
                <li key={row.povId}>
                  <a href={povLink(row.povId)}>{row.name}</a>
                </li>
              ))}
            </ul>
          )}
          <label>
            POV name <input name="name" required maxLength={120} />
          </label>
          <label>
            Evaluation type{" "}
            <select name="type">
              <option value="traditional">Traditional</option>
              <option value="labs">Lab-based</option>
            </select>
          </label>
          <p className="muted">Required product: Moveworks</p>
          <button type="submit" disabled={action.busy}>
            Register POV
          </button>
        </form>
      </details>
      {action.notice}
    </section>
  );
}

function MyWorkspacePage() {
  const [state] = useApi<RegistryIndex>("/povs");
  const [workspace] = useApi<OperationsWorkspace>("/workspaces/my");
  return (
    <>
      <h1>My workspace</h1>
      <Loaded state={state}>
        {(index) => (
          <>
            <Loaded state={workspace}>
              {(data) => (
                <>
                  <section aria-label="POVs in your scope">
                    <h2>POVs in your scope</h2>
                    <FilteredRegistry rows={index.rows} relationships={data} />
                  </section>
                  <WorkspaceActivity data={data} kind="my" />
                </>
              )}
            </Loaded>
            {index.registrationOpportunities.length > 0 && (
              <Registration index={index} />
            )}
          </>
        )}
      </Loaded>
    </>
  );
}

function ClosePov({
  detail,
  update,
}: {
  detail: PovDetail;
  update: (value: PovDetail) => void;
}) {
  const [outcome, setOutcome] = useState("");
  const action = useAction();
  if (!detail.closureOutcomes.length) return null;
  return (
    <section aria-labelledby="close-heading">
      <h2 id="close-heading">Close POV</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const body = Object.fromEntries(new FormData(event.currentTarget));
          action.submit(async () => {
            update(
              await api<PovDetail>(
                `/povs/${encodeURIComponent(detail.row.povId)}/closure`,
                undefined,
                { method: "POST", body },
              ),
            );
            return undefined;
          });
        }}
      >
        <label>
          Outcome{" "}
          <select
            name="outcome"
            required
            value={outcome}
            onChange={(event) => setOutcome(event.target.value)}
          >
            <option value="" disabled>
              Select an outcome
            </option>
            {detail.closureOutcomes.map((key) => (
              <option key={key} value={key}>
                {outcomes[key]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Completion date <input type="date" name="completedOn" required />
        </label>
        <label>
          Rationale <textarea name="rationale" required maxLength={1500} />
        </label>
        {outcome === "technical_win" && (
          <fieldset>
            <legend>Technical Win evidence</legend>
            <p className="muted">
              The current checklist will be recorded with the closure. Leave
              unknown notes blank.
            </p>
            <label>
              Champion acknowledgment{" "}
              <select name="acknowledgmentStatus" defaultValue="not_recorded">
                <option value="not_recorded">Not recorded</option>
                <option value="pending">Pending</option>
                <option value="received">Received</option>
              </select>
            </label>
            <label>
              Acknowledgment evidence{" "}
              <textarea name="acknowledgmentEvidence" maxLength={1500} />
            </label>
            <label>
              Supporting notes{" "}
              <textarea name="supportingNotes" maxLength={1500} />
            </label>
            <label>
              Outstanding objections{" "}
              <textarea name="objections" maxLength={1500} />
            </label>
            <label>
              Commercial next steps{" "}
              <textarea name="commercialNextSteps" maxLength={1500} />
            </label>
          </fieldset>
        )}
        <button type="submit" disabled={action.busy}>
          Record closure
        </button>
        {action.notice}
      </form>
    </section>
  );
}

function DetailPage({ id }: { id: string }) {
  const [state, setState] = useApi<PovDetail>(povLink(id));
  const update = (value: PovDetail) => setState({ value });
  return (
    <Loaded state={state}>
      {(detail) => (
        <>
          <header className="pov-summary">
            <p className="eyebrow">{detail.row.accountName}</p>
            <h1>{detail.row.name}</h1>
            <p className="pov-subtitle">
              {detail.row.opportunityName} ·{" "}
              {detail.row.type === "traditional" ? "Traditional" : "Lab-based"}{" "}
              evaluation
            </p>
            <div className="status-group">
              <StatusBadge value={detail.row.lifecycle} />
              <StatusBadge value={detail.row.health} />
            </div>
            {detail.healthReasons && detail.healthReasons.length > 0 && (
              <div className="pov-risk-summary" data-health={detail.row.health}>
                <h2>Execution risk and attention</h2>
                <ul>
                  {detail.healthReasons.map(({ ruleId, reason }) => (
                    <li key={ruleId}>
                      <strong>
                        {ruleNames[ruleId] ?? "Execution signal"}:
                      </strong>{" "}
                      {alertReasonLabel(reason)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <dl className="pov-facts">
              <div>
                <dt>Accountable SE</dt>
                <dd>{detail.row.primeSeName ?? "Unassigned"}</dd>
              </div>
              <div>
                <dt>Responsible team</dt>
                <dd>{detail.row.teamName ?? "Unassigned"}</dd>
              </div>
              {detail.commercial && (
                <>
                  <div>
                    <dt>Opportunity value</dt>
                    <dd>{currency(detail.commercial.valueCents)}</dd>
                  </div>
                  <div>
                    <dt>CRM stage</dt>
                    <dd>{detail.commercial.stage ?? "Unknown"}</dd>
                  </div>
                </>
              )}
              <div>
                <dt>Target date</dt>
                <dd>{date(detail.row.targetCompletionOn)}</dd>
              </div>
            </dl>
          </header>
          <section aria-labelledby="overview-heading">
            <h2 id="overview-heading">POV details</h2>
            <dl>
              <div>
                <dt>Products</dt>
                <dd>{detail.products.map(({ name }) => name).join(", ")}</dd>
              </div>
              {detail.row.reconciliation && (
                <div>
                  <dt>Reconciliation</dt>
                  <dd>{detail.row.reconciliation}</dd>
                </div>
              )}
              {detail.commercial && (
                <>
                  <div>
                    <dt>AE</dt>
                    <dd>{detail.commercial.ae ?? "Unknown"}</dd>
                  </div>
                  <div>
                    <dt>CRM outcome / close date</dt>
                    <dd>
                      {detail.commercial.outcome ?? "Unknown"} /{" "}
                      {detail.commercial.outcome === "pending" &&
                      detail.commercial.forecastCloseOn
                        ? `${date(detail.commercial.forecastCloseOn)} (forecast)`
                        : date(detail.commercial.closedOn, "Unknown")}
                    </dd>
                  </div>
                </>
              )}
            </dl>
          </section>
          <Execution detail={detail} update={update} />
          <Staffing detail={detail} update={update} />
          <Effort detail={detail} update={update} />
          {detail.closure && (
            <section aria-labelledby="closure-heading">
              <h2 id="closure-heading">Recorded closure</h2>
              <p>
                <strong>{outcomes[detail.closure.snapshot.outcome]}</strong> ·{" "}
                {date(detail.closure.snapshot.completedOn)}
              </p>
              <p>{detail.closure.snapshot.rationale}</p>
              <dl>
                <div>
                  <dt>Primary SE at closure</dt>
                  <dd>{detail.closure.accountableSeName ?? "Unassigned"}</dd>
                </div>
                <div>
                  <dt>Responsible team at closure</dt>
                  <dd>{detail.closure.teamName}</dd>
                </div>
              </dl>
              {detail.closure.snapshot.evidence && (
                <WinEvidence evidence={detail.closure.snapshot.evidence} />
              )}
            </section>
          )}
          {detail.access === "full" && (
            <PovSourcesPanel
              povId={id}
              key={id}
              requirementVersion={JSON.stringify([
                detail.row.lifecycle,
                detail.row.primeSeName,
                detail.row.teamName,
                detail.staffing?.currentPrimeSeId,
                detail.staffing?.currentTeamId,
                detail.execution.actualStartOn,
                detail.criteria.some(({ text }) => text.trim().length > 0),
              ])}
              onChange={async () =>
                setState({ value: await api<PovDetail>(povLink(id)) })
              }
            />
          )}
          <ClosePov detail={detail} update={update} />
          <Activity detail={detail} />
        </>
      )}
    </Loaded>
  );
}

function WinEvidence({
  evidence,
}: {
  evidence: NonNullable<
    NonNullable<PovDetail["closure"]>["snapshot"]["evidence"]
  >;
}) {
  const acknowledgments = {
    received: "Received",
    pending: "Pending",
    not_recorded: "Not recorded",
  };
  return (
    <>
      <h3>Recorded Technical Win evidence</h3>
      <dl>
        <div>
          <dt>Champion acknowledgment</dt>
          <dd>{acknowledgments[evidence.acknowledgmentStatus]}</dd>
        </div>
        <div>
          <dt>Acknowledgment evidence</dt>
          <dd>{evidence.acknowledgmentEvidence ?? "Not recorded"}</dd>
        </div>
        <div>
          <dt>Supporting notes</dt>
          <dd>{evidence.supportingNotes ?? "Not recorded"}</dd>
        </div>
        <div>
          <dt>Outstanding objections</dt>
          <dd>{evidence.objections ?? "Not recorded"}</dd>
        </div>
        <div>
          <dt>Commercial next steps</dt>
          <dd>{evidence.commercialNextSteps ?? "Not recorded"}</dd>
        </div>
      </dl>
      {evidence.criteriaResults.length > 0 && (
        <ul>
          {evidence.criteriaResults.map(({ id, text, result }) => (
            <li key={id}>
              {text}: {result ?? "No result recorded"}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function SettingsPage() {
  const [state, setState] = useApi<RegistrySettings>("/settings");
  return (
    <>
      <h1>Settings</h1>
      <Loaded state={state}>
        {(data) => (
          <>
            <section aria-labelledby="settings-heading">
              <h2 id="settings-heading">Workspace configuration</h2>
              <h3>Product catalog</h3>
              <ul>
                {data.products.map(({ id, name }) => (
                  <li key={id}>
                    {name}
                    {id === "moveworks" && " (required)"}
                  </li>
                ))}
              </ul>
              <h3>Teams</h3>
              <ul>
                {data.teams.map(({ id, name }) => (
                  <li key={id}>{name}</li>
                ))}
              </ul>
            </section>
            <RiskRuleSettings
              data={data}
              update={(value) => setState({ value })}
            />
            <SourceWorkspaceReset />
          </>
        )}
      </Loaded>
    </>
  );
}

export function WorkspaceApp() {
  const [session] = useApi<PersonaSession>("/session");
  const [directory] = useApi<{ personas: PersonaSummary[] }>("/personas");
  const [access] = useApi<{ sharedSignIn: boolean }>("/access");
  const action = useAction();
  const [selection, setSelection] = useState("");
  const persona = session.value?.persona;
  const path = window.location.pathname.replace(/\/$/, "");
  const route = path.toLowerCase();
  const search = window.location.search;
  useEffect(() => {
    const destination = persona && entryDestination(path, search, persona.role);
    if (destination) window.location.replace(destination);
  }, [path, search, persona]);
  function page() {
    if (route === "/integrations" || route === "/settings") {
      if (!session.value?.capabilities.administration)
        return <p role="alert">Administrator access required.</p>;
      return route === "/integrations" ? (
        <SourcesIntegrationsPage />
      ) : (
        <SettingsPage />
      );
    }
    if (route.startsWith("/povs/"))
      return <DetailPage id={decodeURIComponent(path.slice(6))} />;
    if (route === "/my-workspace") return <MyWorkspacePage />;
    if (route === "/team-workspace")
      return session.value?.capabilities.teamWorkspace ? (
        <OperationsPage />
      ) : (
        <p role="alert">Team workspace is not available in this view.</p>
      );
    if (route === "/notifications") return <NotificationsPage />;
    if (route === "/reporting") return <ReportingView />;
    return <MyWorkspacePage />;
  }
  return (
    <main className="workspace">
      <header className="workspace-header">
        <div className="brand-lockup">
          <p className="brand">Factory</p>
          <p className="brand-context">POV Operations Platform</p>
        </div>
        <Loaded state={directory}>
          {({ personas }) => (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                action.submit(async () => {
                  const selected = await api<PersonaSession>(
                    "/session",
                    undefined,
                    {
                      method: "POST",
                      body: { personaId: selection || persona?.id },
                    },
                  );
                  if (selected.persona)
                    window.location.assign(
                      roleLandingPath(selected.persona.role),
                    );
                  return undefined;
                });
              }}
              className="persona-form"
            >
              <label>
                View as{" "}
                <select
                  value={selection || persona?.id || ""}
                  onChange={(event) => setSelection(event.target.value)}
                >
                  <option value="" disabled>
                    Choose a view
                  </option>
                  {personas.map(({ id, label }) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" disabled={!selection || action.busy}>
                Use view
              </button>
              {action.notice}
            </form>
          )}
        </Loaded>
      </header>
      <nav aria-label="Workspace navigation">
        {persona && (
          <>
            <a
              href="/my-workspace"
              aria-current={
                route === "/my-workspace" || route === "/povs"
                  ? "page"
                  : undefined
              }
            >
              My workspace
            </a>
            <a
              href="/reporting"
              aria-current={route === "/reporting" ? "page" : undefined}
            >
              Reporting
            </a>
            <a
              href="/notifications"
              aria-current={route === "/notifications" ? "page" : undefined}
            >
              Notifications
            </a>
          </>
        )}
        {session.value?.capabilities.teamWorkspace && (
          <a
            href="/team-workspace"
            aria-current={route === "/team-workspace" ? "page" : undefined}
          >
            Team workspace
          </a>
        )}
        {session.value?.capabilities.administration && (
          <>
            <a
              href="/integrations"
              aria-current={route === "/integrations" ? "page" : undefined}
            >
              Integrations
            </a>
            <a
              href="/settings"
              aria-current={route === "/settings" ? "page" : undefined}
            >
              Settings
            </a>
          </>
        )}
        <a href="/status">Service status</a>
        {access.value?.sharedSignIn && (
          <form method="post" action="/sign-out" className="sign-out-form">
            <button type="submit" className="secondary-action">
              Sign out
            </button>
          </form>
        )}
      </nav>
      <Loaded state={session}>
        {({ persona }) =>
          persona ? (
            entryDestination(path, search, persona.role) ? (
              <p role="status">Opening your workspace…</p>
            ) : (
              page()
            )
          ) : (
            <section>
              <h1>Choose a view</h1>
            </section>
          )
        }
      </Loaded>
    </main>
  );
}
