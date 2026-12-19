import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import type { ClosureOutcome } from "../../src/contracts/pov.ts";
import type {
  FixtureIntegration,
  PovDetail,
  RegistryIndex,
  RegistrySettings,
} from "../../src/contracts/registry.ts";
import type {
  PersonaRole,
  PersonaSession,
  PersonaSummary,
} from "../../src/contracts/session.ts";

const roles: Record<PersonaRole, string> = {
  se: "SE",
  manager: "SE Manager",
  executive: "SE Executive",
  admin: "Administrator",
};
const outcomes: Record<ClosureOutcome, string> = {
  technical_win: "Technical Win",
  technical_loss: "Technical Loss",
  inconclusive: "Inconclusive",
  cancelled: "Cancelled",
};
const lifecycle = {
  planned: "Planned",
  active: "Active",
  on_hold: "On Hold",
  closed: "Closed",
};
const povLink = (id: string) => `/povs/${encodeURIComponent(id)}`;

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function api<T>(
  path: string,
  signal?: AbortSignal,
  write?: { method: string; body: object },
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    signal,
    ...(write
      ? {
          method: write.method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(write.body),
        }
      : {}),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const messages: Record<string, string> = {
      invalid_completion_date: "Enter a valid completion date.",
      completion_before_start:
        "Completion cannot be before the actual start date.",
      acknowledgment_evidence_required:
        "Describe the acknowledgment before choosing Received.",
      fixture_target_unavailable:
        "The pinned fixture request could not be linked to the Lantern POV.",
    };
    throw new ApiError(
      response.status,
      messages[data?.error] ??
        {
          401: "Select a fictional persona to continue.",
          403: "This action is not available to the selected persona.",
          404: "This page or POV is not available.",
        }[response.status as 401 | 403 | 404] ??
        "The request could not be completed. Review your inputs and try again.",
    );
  }
  return response.json();
}

type Load<T> =
  | { value: T; error?: never }
  | { value?: never; error: string }
  | { value?: never; error?: never };

function useApi<T>(path: string) {
  const [state, setState] = useState<Load<T>>({});
  useEffect(() => {
    const controller = new AbortController();
    void api<T>(path, controller.signal)
      .then((value) => setState({ value }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setState({
            error:
              error instanceof ApiError
                ? error.message
                : "Could not load workspace data.",
          });
      });
    return () => controller.abort();
  }, [path]);
  return [state, setState] as const;
}

function Loaded<T>({
  state,
  children,
}: {
  state: Load<T>;
  children: (value: T) => ReactNode;
}) {
  if (state.error) return <p role="alert">{state.error}</p>;
  if (state.value === undefined) return <p role="status">Loading…</p>;
  return children(state.value);
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  function submit(run: () => Promise<string | undefined>) {
    setBusy(true);
    setNotice(undefined);
    void run()
      .then((message) => {
        if (message) setNotice({ text: message });
      })
      .catch((error: unknown) =>
        setNotice({
          text:
            error instanceof ApiError
              ? error.message
              : "Could not save the change.",
          error: true,
        }),
      )
      .finally(() => setBusy(false));
  }
  return {
    busy,
    submit,
    notice: notice && (
      <p className="notice" role={notice.error ? "alert" : "status"}>
        {notice.text}
      </p>
    ),
  };
}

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
      <h2 id="register-heading">Register a Planned POV</h2>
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
        {action.notice}
      </form>
    </section>
  );
}

function RegistryPage() {
  const [state] = useApi<RegistryIndex>("/povs");
  return (
    <>
      <h1>POV Registry</h1>
      <Loaded state={state}>
        {(index) => (
          <>
            <section aria-label="POVs in your scope">
              <h2>POVs in your scope</h2>
              {index.rows.length === 0 ? (
                <p>No POVs are currently visible to this persona.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>POV</th>
                        <th>Account</th>
                        <th>Lifecycle</th>
                        <th>Prime SE</th>
                        <th>Team</th>
                      </tr>
                    </thead>
                    <tbody>
                      {index.rows.map((row) => (
                        <tr key={row.povId}>
                          <td>
                            <a href={povLink(row.povId)}>{row.name}</a>
                          </td>
                          <td>{row.accountName}</td>
                          <td>{lifecycle[row.lifecycle]}</td>
                          <td>{row.primeSeName ?? "Unassigned"}</td>
                          <td>{row.teamName ?? "Unassigned"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            {index.registrationOpportunities.length > 0 && (
              <Registration index={index} />
            )}
          </>
        )}
      </Loaded>
    </>
  );
}

function Staffing({
  detail,
  update,
}: {
  detail: PovDetail;
  update: (value: PovDetail) => void;
}) {
  const action = useAction();
  if (!detail.staffing) return null;
  return (
    <section aria-labelledby="staff-heading">
      <h2 id="staff-heading">Staffing</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const body = Object.fromEntries(new FormData(event.currentTarget));
          action.submit(async () => {
            update(
              await api<PovDetail>(
                `/povs/${encodeURIComponent(detail.row.povId)}/staffing`,
                undefined,
                { method: "PUT", body },
              ),
            );
            return "Prime SE saved.";
          });
        }}
      >
        <label>
          Prime Moveworks SE{" "}
          <select
            required
            name="primeSeId"
            defaultValue={detail.staffing.currentPrimeSeId ?? ""}
          >
            <option value="" disabled>
              Select an SE
            </option>
            {detail.staffing.candidates.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={action.busy}>
          Save assignment
        </button>
        {action.notice}
      </form>
    </section>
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
          <p className="eyebrow">
            {detail.row.accountName} / {detail.row.opportunityName}
          </p>
          <h1>{detail.row.name}</h1>
          <p className="intro">
            {lifecycle[detail.row.lifecycle]} ·{" "}
            {detail.row.type === "traditional" ? "Traditional" : "Lab-based"}
          </p>
          <section aria-labelledby="overview-heading">
            <h2 id="overview-heading">POV details</h2>
            <dl>
              <div>
                <dt>Prime SE</dt>
                <dd>{detail.row.primeSeName ?? "Unassigned"}</dd>
              </div>
              <div>
                <dt>Team</dt>
                <dd>{detail.row.teamName ?? "Unassigned"}</dd>
              </div>
              <div>
                <dt>Products</dt>
                <dd>{detail.products.map(({ name }) => name).join(", ")}</dd>
              </div>
            </dl>
            {detail.scope && <p>{detail.scope}</p>}
            {detail.criteria.length > 0 && (
              <>
                <h3>Success criteria</h3>
                <ul>
                  {detail.criteria.map(({ id, text, target }) => (
                    <li key={id}>
                      {text}
                      {target && ` (${target})`}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
          {detail.closure && (
            <section aria-labelledby="closure-heading">
              <h2 id="closure-heading">Recorded closure</h2>
              <p>
                <strong>{outcomes[detail.closure.snapshot.outcome]}</strong> ·{" "}
                {detail.closure.snapshot.completedOn}
              </p>
              <p>{detail.closure.snapshot.rationale}</p>
              <dl>
                <div>
                  <dt>Accountable SE at closure</dt>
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
          {detail.row.type === "traditional" && (
            <section aria-labelledby="eval-heading">
              <h2 id="eval-heading">Eval Instances</h2>
              {detail.environments.length === 0 ? (
                <p>No linked Eval Instance requests.</p>
              ) : (
                detail.environments.map(({ request, instances }) => (
                  <div className="environment" key={request.externalId}>
                    <p>
                      <strong>Request</strong> <code>{request.externalId}</code>{" "}
                      · {request.status}
                    </p>
                    <ul>
                      {instances.map((instance) => (
                        <li key={instance.externalId}>
                          <strong>
                            {instance.platform === "servicenow"
                              ? "ServiceNow"
                              : "Moveworks"}
                          </strong>{" "}
                          · {instance.status} <code>{instance.externalId}</code>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              )}
            </section>
          )}
          <Staffing detail={detail} update={update} />
          <ClosePov detail={detail} update={update} />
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

function IntegrationsPage() {
  const [state, setState] = useApi<FixtureIntegration>("/integrations");
  const action = useAction();
  return (
    <>
      <h1>Integrations</h1>
      <Loaded state={state}>
        {(data) => (
          <section aria-labelledby="fixture-heading">
            <h2 id="fixture-heading">Eval Instances fixture feed</h2>
            <p>Offline fixture mode. No PurpleSuite calls are made.</p>
            <dl>
              <div>
                <dt>Seed anchor</dt>
                <dd>{data.seedAnchor}</dd>
              </div>
              <div>
                <dt>Fixture revision</dt>
                <dd>{data.revision}</dd>
              </div>
              <div>
                <dt>Requests</dt>
                <dd>{data.requestCount}</dd>
              </div>
              <div>
                <dt>Eval Instances</dt>
                <dd>{data.instanceCount}</dd>
              </div>
              <div>
                <dt>Last successful sync</dt>
                <dd>{data.lastSuccessfulSyncAt ?? "Not run yet"}</dd>
              </div>
            </dl>
            <button
              type="button"
              disabled={action.busy}
              onClick={() =>
                action.submit(async () => {
                  const value = await api<FixtureIntegration>(
                    "/integrations/eval-instances/sync",
                    undefined,
                    { method: "POST", body: {} },
                  );
                  setState({ value });
                  return `Sync completed: ${value.requestCount} request, ${value.instanceCount} Eval Instance.`;
                })
              }
            >
              {data.revision === 0
                ? "Sync first Eval Instance"
                : "Re-run fixture sync"}
            </button>
            {action.notice}
          </section>
        )}
      </Loaded>
    </>
  );
}

function SettingsPage() {
  const [state] = useApi<RegistrySettings>("/settings");
  return (
    <>
      <h1>Settings</h1>
      <Loaded state={state}>
        {(data) => (
          <section aria-labelledby="settings-heading">
            <h2 id="settings-heading">Offline workspace configuration</h2>
            <h3>Product catalog</h3>
            <ul>
              {data.products.map(({ id, name }) => (
                <li key={id}>{name} (required)</li>
              ))}
            </ul>
            <h3>Teams</h3>
            <ul>
              {data.teams.map(({ id, name }) => (
                <li key={id}>{name}</li>
              ))}
            </ul>
          </section>
        )}
      </Loaded>
    </>
  );
}

export function WorkspaceApp() {
  const [session] = useApi<PersonaSession>("/session");
  const [directory] = useApi<{ personas: PersonaSummary[] }>("/personas");
  const action = useAction();
  const [selection, setSelection] = useState("");
  const persona = session.value?.persona;
  const path = window.location.pathname.replace(/\/$/, "");
  const route = path.toLowerCase();
  function page() {
    if (route === "/integrations" || route === "/settings") {
      if (!session.value?.capabilities.administration)
        return <p role="alert">Administrator access required.</p>;
      return route === "/integrations" ? (
        <IntegrationsPage />
      ) : (
        <SettingsPage />
      );
    }
    if (route.startsWith("/povs/"))
      return <DetailPage id={decodeURIComponent(path.slice(6))} />;
    return <RegistryPage />;
  }
  return (
    <main className="workspace">
      <header className="workspace-header">
        <div>
          {directory.value && <p className="eyebrow">Offline fixture mode</p>}
          <p className="brand">POV Operations Platform</p>
        </div>
        <Loaded state={directory}>
          {({ personas }) => (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                action.submit(async () => {
                  await api<PersonaSession>("/session", undefined, {
                    method: "POST",
                    body: { personaId: selection || persona?.id },
                  });
                  window.location.assign("/povs");
                  return undefined;
                });
              }}
              className="persona-form"
            >
              <label>
                Fictional persona{" "}
                <select
                  value={selection || persona?.id || ""}
                  onChange={(event) => setSelection(event.target.value)}
                >
                  <option value="" disabled>
                    Select a persona
                  </option>
                  {personas.map(({ id, label, role }) => (
                    <option key={id} value={id}>
                      {roles[role]} · {label}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" disabled={!selection || action.busy}>
                Use persona
              </button>
              {action.notice}
            </form>
          )}
        </Loaded>
      </header>
      <nav aria-label="Workspace navigation">
        {persona && <a href="/povs">POV Registry</a>}
        {session.value?.capabilities.administration && (
          <>
            <a href="/integrations">Integrations</a>
            <a href="/settings">Settings</a>
          </>
        )}
        <a href="/status">Service status</a>
      </nav>
      <Loaded state={session}>
        {({ persona }) =>
          persona ? (
            page()
          ) : (
            <section>
              <h1>Choose a fictional persona</h1>
              <p>
                This local workspace uses fictional records and simulated
                personas, not enterprise authentication.
              </p>
            </section>
          )
        }
      </Loaded>
    </main>
  );
}
