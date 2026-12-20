import { type FormEvent, useEffect, useState } from "react";
import {
  type IntegrationSourcesView,
  type PovSourcesView,
  requiredSourceLabels,
  type SourceIssue,
  sourceNames,
  workspaceResetConfirmation,
} from "../../src/contracts/source-workspace.ts";
import type { SourceSystem } from "../../src/contracts/sources.ts";
import { type SourceDecision, sourceApi } from "./source-api.ts";
import { useAction } from "./workspace-api.tsx";
import "./sources.css";

const stages = [
  "Baseline",
  "ServiceNow member",
  "Moveworks member",
  "Replacement + unmatched request",
];
const labels = {
  live: "Read-only API",
  fixture: "Sample data",
  synthetic: "Sample source",
};
const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Could not load sources.";

function DecisionForm({
  save,
  allowLink = false,
  requireTarget = false,
  unlinkOnly = false,
  candidates = [],
}: {
  save: (data: SourceDecision) => Promise<void>;
  allowLink?: boolean;
  requireTarget?: boolean;
  unlinkOnly?: boolean;
  candidates?: { id: string; label: string }[];
}) {
  const { busy, submit: run, notice: feedback } = useAction();
  const [disposition, setDisposition] = useState<SourceDecision["disposition"]>(
    unlinkOnly ? "unlink" : "dismiss",
  );
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const choice = form.get("povId");
    void run(async () => {
      await save({
        disposition,
        reason: String(form.get("reason") ?? ""),
        ...(choice ? { povId: String(choice) } : {}),
      });
      return "Source decision recorded.";
    });
  }
  return (
    <details>
      <summary>
        {unlinkOnly ? "Unlink source record" : "Record source decision"}
      </summary>
      <form className="sources-form" onSubmit={submit}>
        {!unlinkOnly && allowLink && (
          <label>
            Decision
            <select
              value={disposition}
              onChange={(event) =>
                setDisposition(
                  event.target.value === "link" ? "link" : "dismiss",
                )
              }
            >
              <option value="dismiss">Dismiss discrepancy</option>
              <option value="link">Link accepted record</option>
            </select>
          </label>
        )}
        {disposition === "link" && requireTarget && (
          <label>
            Target POV
            <select name="povId" required defaultValue="">
              <option value="">Select an eligible engagement</option>
              {candidates.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Reason
          <input required name="reason" maxLength={500} />
        </label>
        <button type="submit" disabled={busy}>
          {unlinkOnly ? "Unlink" : "Save decision"}
        </button>
        {feedback}
      </form>
    </details>
  );
}

function IssueList({
  issues,
  povId,
  resolve,
}: {
  issues: SourceIssue[];
  povId?: string;
  resolve?: (id: string, decision: SourceDecision) => Promise<void>;
}) {
  if (!issues.length) return <p>No open source issues.</p>;
  return (
    <ul className="sources-list">
      {issues.map((issue) => (
        <li key={issue.id}>
          <strong>
            {issue.kind === "ambiguous"
              ? "Ambiguous match"
              : issue.kind === "conflicting"
                ? "Conflict"
                : "Unmatched"}
          </strong>
          {issue.source && (
            <span>
              {" "}
              · {sourceNames[issue.source]} <code>{issue.externalId}</code>
            </span>
          )}
          <p>{issue.details}</p>
          {!povId && issue.povId && (
            <a href={`/povs/${encodeURIComponent(issue.povId)}`}>Open POV</a>
          )}
          {resolve && (
            <DecisionForm
              allowLink={Boolean(issue.candidates?.length)}
              candidates={issue.candidates}
              requireTarget={!povId}
              save={(decision) => resolve(issue.id, decision)}
            />
          )}
        </li>
      ))}
    </ul>
  );
}

export function SourcesIntegrationsPage() {
  const [data, setData] = useState<IntegrationSourcesView>();
  const [error, setError] = useState<string>();
  const { busy, submit: run, notice: feedback } = useAction();
  useEffect(() => {
    const controller = new AbortController();
    void sourceApi
      .status(controller.signal)
      .then(setData)
      .catch((error) => {
        if (!controller.signal.aborted) setError(errorMessage(error));
      });
    return () => controller.abort();
  }, []);

  function sync(source: SourceSystem, action: "sync" | "advance" | "replay") {
    void run(async () => {
      const next = await sourceApi.sync(source, action);
      setData(next);
      const attempt = next.sources.find(
        (entry) => entry.source === source,
      )?.attempt;
      if (attempt?.status !== "succeeded")
        throw new Error(attempt?.error ?? "Sync did not complete.");
      return `${sourceNames[source]}: ${attempt.processed} processed, ${attempt.added} new, ${attempt.unmatched} unmatched, ${attempt.conflicting} conflicting.`;
    });
  }

  return (
    <div className="sources-panel">
      <p className="eyebrow">Source operations</p>
      <h1>Integrations</h1>
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <p role="status">Loading sources…</p>
      ) : (
        <>
          <p>
            <strong>
              {data.mode === "offline" ? "Sample data" : "PurpleSuite data"}
            </strong>
            {data.mode === "offline"
              ? " · No PurpleSuite calls are made."
              : " · PurpleSuite records are read only."}
          </p>
          <p>
            {data.environmentScenario === "plan_backed"
              ? "POV environment records"
              : `Stage ${data.revision}: ${stages[data.revision] ?? "Unknown"}`}{" "}
            · {data.requestCount} requests · {data.instanceCount} Eval Instances
            · {data.grantCount} Labs grants
          </p>
          {feedback}
          <div className="sources-grid">
            {data.sources.map(
              ({ source, label, attempt, lastSuccessfulSyncAt, stale }) => (
                <section key={source}>
                  <h2>{sourceNames[source]}</h2>
                  <p>
                    {labels[label]} · {attempt?.status ?? "Not yet synced"}
                    {stale ? " · Last-known data (stale)" : ""}
                  </p>
                  <dl>
                    <dt>Most recent attempt</dt>
                    <dd>{attempt?.startedAt ?? "None"}</dd>
                    <dt>Last successful sync</dt>
                    <dd>{lastSuccessfulSyncAt ?? "None"}</dd>
                    {attempt && (
                      <>
                        <dt>Processed / Matched / New</dt>
                        <dd>
                          {attempt.processed} / {attempt.matched} /{" "}
                          {attempt.added}
                        </dd>
                        <dt>Unmatched / Conflicting</dt>
                        <dd>
                          {attempt.unmatched} / {attempt.conflicting}
                        </dd>
                      </>
                    )}
                  </dl>
                  {attempt?.error && <p role="alert">{attempt.error}</p>}
                  <div className="sources-actions">
                    {source === "eval_instances" &&
                    data.environmentScenario !== "plan_backed" ? (
                      <>
                        <button
                          type="button"
                          disabled={busy || data.revision >= 3}
                          onClick={() => sync(source, "advance")}
                        >
                          Next Eval Instances stage
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => sync(source, "replay")}
                        >
                          Repeat current stage
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => sync(source, "sync")}
                      >
                        Sync {sourceNames[source]}
                      </button>
                    )}
                  </div>
                </section>
              ),
            )}
          </div>
          <section>
            <h2>Open source issues</h2>
            <IssueList
              issues={data.issues}
              resolve={async (id, decision) => {
                await sourceApi.issue(id, decision);
                setData(await sourceApi.status(new AbortController().signal));
              }}
            />
          </section>
        </>
      )}
    </div>
  );
}

export function SourceWorkspaceReset({
  onReset = () => window.location.reload(),
}: {
  onReset?: () => void;
} = {}) {
  const [confirmation, setConfirmation] = useState("");
  const { busy, submit: run, notice: feedback } = useAction();
  return (
    <section className="sources-panel">
      <h2>Reset workspace</h2>
      <p>
        This replaces local POVs, links, source decisions and workspace edits
        with the starting data. It never contacts PurpleSuite.
      </p>
      <form
        className="sources-form"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await sourceApi.reset(confirmation);
            setConfirmation("");
            onReset();
            return "Workspace reset.";
          });
        }}
      >
        <label>
          Type <code>{workspaceResetConfirmation}</code> to confirm
          <input
            autoComplete="off"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </label>
        <button
          type="submit"
          disabled={busy || confirmation !== workspaceResetConfirmation}
        >
          Reset workspace
        </button>
        {feedback}
      </form>
    </section>
  );
}

function PlanSelection({
  data,
  povId,
  refresh,
}: {
  data: PovSourcesView;
  povId: string;
  refresh: () => Promise<void>;
}) {
  const [selectedId, setSelectedId] = useState("");
  const { busy, submit: run, notice } = useAction();
  const selected = data.availablePlans.find((p) => p.id === selectedId);
  return (
    <section aria-label="Select plan input">
      <h3>Select plan input</h3>
      <p>
        Link an accepted plan on this CRM opportunity. Apply one selected plan
        to editable scope and criteria, without merging other plans or
        overwriting manual edits.
      </p>
      {data.availablePlans.length === 0 ? (
        <p>No eligible accepted plans on this opportunity.</p>
      ) : (
        <form
          className="sources-form"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const action = String(form.get("action"));
            void run(async () => {
              if (!selected || (action !== "link" && action !== "apply"))
                throw new Error("Select a plan and action.");
              const result = await sourceApi.plan(povId, selected.id, action, {
                expectedRevision: selected.revision,
                reason: String(form.get("reason") ?? ""),
                ...(action === "apply"
                  ? { expectedWorkspaceRevision: data.workspaceRevision }
                  : {}),
              });
              await refresh();
              return result.status === "unchanged"
                ? "Already recorded. Local edits were preserved."
                : action === "link"
                  ? "Plan linked. Scope and criteria remain unchanged until you apply it."
                  : "Selected plan applied to scope and criteria.";
            });
          }}
        >
          <label>
            Accepted plan
            <select
              required
              value={selectedId}
              onChange={(event) => setSelectedId(event.target.value)}
            >
              <option value="">Select a plan</option>
              {data.availablePlans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} · {p.id}
                  {p.linked ? " · Linked" : ""}
                </option>
              ))}
            </select>
          </label>
          {selected && (
            <div>
              <p>Source revision: {selected.revision ?? "Not supplied"}</p>
              <p>{selected.scope ?? "No source scope."}</p>
              <ul>
                {selected.criteria?.map((c, i) => (
                  <li key={c.sourceId ?? `${i}:${c.text}`}>
                    {c.text}
                    {c.target ? ` · ${c.target}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <label>
            Action
            <select name="action" defaultValue="link">
              <option value="link">Link selected plan only</option>
              {data.canApplyPlan && selected?.linked && (
                <option value="apply">Apply selected plan</option>
              )}
            </select>
          </label>
          <label>
            Reason
            <input name="reason" required maxLength={500} />
          </label>
          <button type="submit" disabled={busy || !selected}>
            Record plan action
          </button>
          {notice}
        </form>
      )}
      {data.scopeProvenance && (
        <p>
          Last applied input: {data.scopeProvenance.planId} · Revision{" "}
          {data.scopeProvenance.revision ?? "Not supplied"} ·{" "}
          {data.scopeProvenance.appliedAt}. Subsequent manual edits remain
          local.
        </p>
      )}
    </section>
  );
}

export function PovSourcesPanel({
  povId,
  requirementVersion,
  onChange,
}: {
  povId: string;
  requirementVersion: string;
  onChange?: () => Promise<void>;
}) {
  const [data, setData] = useState<PovSourcesView>();
  const [error, setError] = useState<string>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: Registry changes can invalidate this response without changing the POV ID.
  useEffect(() => {
    const controller = new AbortController();
    void sourceApi
      .pov(povId, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) {
          setError(undefined);
          setData(value);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(errorMessage(error));
      });
    return () => controller.abort();
  }, [povId, requirementVersion]);

  function unlink(source: SourceSystem, id: string) {
    return (
      data?.canResolve && (
        <DecisionForm
          unlinkOnly
          save={async ({ reason }) => {
            await sourceApi.unlink(povId, source, id, reason);
            setData(await sourceApi.pov(povId));
            await onChange?.();
          }}
        />
      )
    );
  }

  return (
    <section className="sources-panel" aria-label="Source records">
      <h2>Source records</h2>
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <p role="status">Loading source records…</p>
      ) : (
        <>
          <p className="sources-status">
            Reconciliation: <strong>{data.status}</strong>
          </p>
          {data.requirements.missing.length > 0 && (
            <ul>
              {data.requirements.missing.map((requirement) => (
                <li key={requirement}>{requiredSourceLabels[requirement]}</li>
              ))}
            </ul>
          )}
          <h3>Purple Pages plans</h3>
          {data.canLinkPlan && (
            <PlanSelection
              data={data}
              povId={povId}
              refresh={async () => {
                setData(await sourceApi.pov(povId));
                await onChange?.();
              }}
            />
          )}
          {data.plans.length === 0 ? (
            <p>No linked plans.</p>
          ) : (
            <ul className="sources-list">
              {data.plans.map((plan) => (
                <li key={plan.id}>
                  <strong>{plan.title}</strong> · <code>{plan.id}</code>
                  {plan.scope && <p>{plan.scope}</p>}
                  {plan.criteria?.length ? (
                    <ul>
                      {plan.criteria.map((criterion, index) => (
                        <li
                          key={
                            criterion.sourceId ?? `${index}:${criterion.text}`
                          }
                        >
                          {criterion.text}
                          {criterion.target ? ` · ${criterion.target}` : ""}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {unlink("purple_pages", plan.id)}
                </li>
              ))}
            </ul>
          )}
          <h3>Environments</h3>
          {data.environments.length === 0 && data.grants.length === 0 && (
            <p>No linked environments.</p>
          )}
          <ul className="sources-list">
            {data.environments.map(({ request, instances, provenance }) => (
              <li key={request.externalId}>
                <strong>Eval Instances request</strong>{" "}
                <details>
                  <summary>Source metadata</summary>
                  <p>
                    Provenance: {provenance ?? "Unknown"}. Status and dates
                    describe this source record, not an external provisioning
                    action.
                  </p>
                </details>
                <code>{request.externalId}</code> · {request.status}
                {request.requestedOn && ` · Requested ${request.requestedOn}`}
                <ul>
                  {instances.map((instance) => (
                    <li key={instance.externalId}>
                      {instance.platform === "servicenow"
                        ? "ServiceNow"
                        : "Moveworks"}{" "}
                      · <code>{instance.externalId}</code> · {instance.status}
                      {instance.provisionedOn &&
                        ` · Provisioned ${instance.provisionedOn}`}
                      {instance.retiredOn && ` · Retired ${instance.retiredOn}`}
                    </li>
                  ))}
                </ul>
                {unlink("eval_instances", request.externalId)}
              </li>
            ))}
            {data.grants.map((grant) => (
              <li key={grant.id}>
                <strong>Labs access grant</strong> <code>{grant.id}</code> ·{" "}
                <details>
                  <summary>Source metadata</summary>
                  <p>
                    Provenance: {grant.provenance ?? "Unknown"}. The access ID
                    is distinct from its instance/sandbox reference.
                  </p>
                </details>
                {grant.status}
                {grant.grantedOn && ` · Granted ${grant.grantedOn}`}
                {grant.endsOn && ` · Ends ${grant.endsOn}`}
                {grant.sandboxReference && (
                  <p>
                    Lab instance / sandbox reference (not an access ID):{" "}
                    <code>{grant.sandboxReference}</code>
                  </p>
                )}
                {unlink("labs", grant.id)}
              </li>
            ))}
          </ul>
          <h3>Discrepancies</h3>
          <IssueList
            issues={data.issues}
            povId={povId}
            resolve={
              data.canResolve
                ? async (id, decision) => {
                    await sourceApi.issue(id, decision, povId);
                    setData(await sourceApi.pov(povId));
                    await onChange?.();
                  }
                : undefined
            }
          />
        </>
      )}
    </section>
  );
}
