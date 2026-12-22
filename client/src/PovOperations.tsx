import { useState } from "react";
import type {
  CriterionInput,
  PovDetail,
} from "../../src/contracts/registry.ts";
import { EffortTable, lifecycle, povLink } from "./RegistryViews.tsx";
import { personLabel } from "./people-labels.ts";
import { api, useAction } from "./workspace-api.tsx";
import { date as displayDate } from "./format.ts";

type Props = { detail: PovDetail; update: (detail: PovDetail) => void };
const blankCriterion: CriterionInput = {
  text: "",
  target: null,
  mandatory: false,
  result: null,
  evidence: null,
};

export function Staffing({ detail, update }: Props) {
  const [team, setTeam] = useState(detail.staffing?.currentTeamId ?? "");
  const [prime, setPrime] = useState(detail.staffing?.currentPrimeSeId ?? "");
  const assignment = useAction();
  const grant = useAction();
  const revoke = useAction();
  const staff = detail.staffing;
  const teams = staff?.teams ?? [];
  const candidates = teams.find(({ id }) => id === team)?.candidates ?? [];
  const endpoint = povLink(detail.row.povId);
  function membership(seId: string, kind: string | null) {
    return api<PovDetail>(
      `${endpoint}/contributors/${encodeURIComponent(seId)}`,
      undefined,
      { method: "PUT", body: { kind } },
    );
  }
  return (
    <section aria-label="Staffing and collaboration">
      <h2>People</h2>
      {staff && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            assignment.submit(async () => {
              update(
                await api<PovDetail>(`${endpoint}/staffing`, undefined, {
                  method: "PUT",
                  body: { teamId: team, primeSeId: prime || null },
                }),
              );
              return "Staffing saved.";
            });
          }}
        >
          <label>
            Responsible team
            <select
              name="teamId"
              required
              value={team}
              onChange={(event) => {
                setTeam(event.target.value);
                setPrime("");
              }}
            >
              {!team && (
                <option value="" disabled>
                  Select a team
                </option>
              )}
              {teams.map(({ id, name }) => (
                <option value={id} key={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Primary SE
            <select
              name="primeSeId"
              value={prime}
              onChange={(event) => setPrime(event.target.value)}
            >
              <option value="">Unassigned</option>
              {candidates.map((person) => (
                <option value={person.id} key={person.id}>
                  {personLabel(person)}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={assignment.busy || !team}>
            Save assignment
          </button>
          {assignment.notice}
        </form>
      )}
      <h3>Additional contributors</h3>
      {detail.contributors.length ? (
        <ul>
          {detail.contributors.map((member) => (
            <li key={member.seId}>
              {personLabel(member)} (
              {member.kind === "servicenow_se"
                ? "ServiceNow SE"
                : "Collaborator"}
              ){" "}
              {detail.canRevokeContributors && (
                <button
                  type="button"
                  disabled={revoke.busy}
                  aria-label={`Remove ${member.name}`}
                  onClick={() =>
                    revoke.submit(async () => {
                      update(await membership(member.seId, null));
                      return "Contributor removed.";
                    })
                  }
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p>No additional contributors.</p>
      )}
      {revoke.notice}
      {staff && staff.contributorCandidates.length > 0 && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const values = new FormData(event.currentTarget);
            grant.submit(async () => {
              update(
                await membership(
                  String(values.get("seId")),
                  String(values.get("kind")),
                ),
              );
              return "Contributor saved.";
            });
          }}
        >
          <label>
            Additional contributor
            <select name="seId" required defaultValue="">
              <option value="" disabled>
                Select an SE
              </option>
              {staff.contributorCandidates.map((person) => (
                <option value={person.id} key={person.id}>
                  {personLabel(person)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Contribution
            <select name="kind">
              <option value="collaborator">Collaborator</option>
              <option value="servicenow_se">Designated ServiceNow SE</option>
            </select>
          </label>
          <button type="submit" disabled={grant.busy}>
            Save contributor
          </button>
          {grant.notice}
        </form>
      )}
    </section>
  );
}

export function Effort({ detail, update }: Props) {
  const [date, setDate] = useState("");
  const [minutes, setMinutes] = useState("");
  const action = useAction();
  return (
    <section aria-label="Dated effort">
      <h2>Dated effort</h2>
      {detail.effort.length ? (
        <EffortTable rows={detail.effort} />
      ) : (
        <p>No effort entries visible.</p>
      )}
      {detail.canWriteOwnEffort && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            action.submit(async () => {
              update(
                await api<PovDetail>(
                  `${povLink(detail.row.povId)}/effort/${date}`,
                  undefined,
                  { method: "PUT", body: { minutes: Number(minutes) } },
                ),
              );
              return "Daily effort saved.";
            });
          }}
        >
          <label>
            Work date
            <input
              type="date"
              required
              value={date}
              onChange={(event) => {
                const value = event.target.value;
                setDate(value);
                setMinutes(
                  detail.effort
                    .find((entry) => entry.workDate === value)
                    ?.minutes.toString() ?? "",
                );
              }}
            />
          </label>
          <label>
            My total minutes
            <input
              type="number"
              min="0"
              step="1"
              required
              value={minutes}
              onChange={(event) => setMinutes(event.target.value)}
            />
          </label>
          <button type="submit" disabled={action.busy}>
            Save daily effort
          </button>
          {action.notice}
        </form>
      )}
    </section>
  );
}

export function Execution({ detail, update }: Props) {
  const [criteria, setCriteria] = useState(() =>
    detail.criteria.map((criterion) => ({
      key: criterion.id,
      data: { ...criterion } as CriterionInput,
    })),
  );
  const action = useAction();
  const risk = useAction();
  const editor = detail.executionEditor;
  const { execution } = detail;
  const endpoint = povLink(detail.row.povId);
  function change(key: string, patch: Partial<CriterionInput>) {
    setCriteria((rows) =>
      rows.map((row) =>
        row.key === key ? { ...row, data: { ...row.data, ...patch } } : row,
      ),
    );
  }
  return (
    <section aria-label="Evaluation execution">
      <h2>Execution</h2>
      <dl>
        <div>
          <dt>Planned start</dt>
          <dd>{displayDate(execution.plannedStartOn)}</dd>
        </div>
        <div>
          <dt>Actual start</dt>
          <dd>{displayDate(execution.actualStartOn, "Not recorded")}</dd>
        </div>
        <div>
          <dt>Target completion</dt>
          <dd>{displayDate(execution.targetCompletionOn)}</dd>
        </div>
        <div>
          <dt>Last meaningful update</dt>
          <dd>{displayDate(execution.meaningfulUpdatedAt, "Not recorded")}</dd>
        </div>
      </dl>
      <p>
        <strong>Scope:</strong> {detail.scope ?? "Not recorded"}
      </p>
      <p>
        <strong>Next steps:</strong> {execution.nextSteps ?? "Not recorded"}
      </p>
      <p>
        <strong>Risks:</strong> {execution.risks ?? "Not recorded"}
      </p>
      <h3>Success criteria</h3>
      {detail.criteria.length ? (
        <ul>
          {detail.criteria.map((criterion) => (
            <li key={criterion.id}>
              {criterion.text}
              {criterion.mandatory && " (required)"}
              {criterion.target && ` · Target: ${criterion.target}`} ·{" "}
              {criterion.result ?? "No result recorded"}
              {criterion.evidence && ` · ${criterion.evidence}`}
            </li>
          ))}
        </ul>
      ) : (
        <p>No documented criteria.</p>
      )}
      {editor && (
        <>
          <details>
            <summary>Edit execution and checklist</summary>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const values = new FormData(event.currentTarget);
                action.submit(async () => {
                  update(
                    await api<PovDetail>(`${endpoint}/execution`, undefined, {
                      method: "PUT",
                      body: {
                        ...Object.fromEntries(values),
                        productIds: values.getAll("productIds"),
                        criteria: criteria.map(({ data }) => data),
                      },
                    }),
                  );
                  return "Execution saved.";
                });
              }}
            >
              <label>
                POV name
                <input
                  name="name"
                  defaultValue={detail.row.name}
                  required
                  maxLength={120}
                />
              </label>
              <label>
                Lifecycle
                <select name="lifecycle" defaultValue={detail.row.lifecycle}>
                  <option value="planned">{lifecycle.planned}</option>
                  <option value="active">{lifecycle.active}</option>
                  <option value="on_hold">{lifecycle.on_hold}</option>
                </select>
              </label>
              <label>
                Planned start
                <input
                  type="date"
                  name="plannedStartOn"
                  defaultValue={execution.plannedStartOn ?? ""}
                />
              </label>
              <label>
                Actual start
                <input
                  type="date"
                  name="actualStartOn"
                  defaultValue={execution.actualStartOn ?? ""}
                />
              </label>
              <label>
                Target completion
                <input
                  type="date"
                  name="targetCompletionOn"
                  defaultValue={execution.targetCompletionOn ?? ""}
                />
              </label>
              <label>
                Scope
                <textarea
                  name="scope"
                  maxLength={1500}
                  defaultValue={detail.scope ?? ""}
                />
              </label>
              <label>
                Next steps
                <textarea
                  name="nextSteps"
                  maxLength={1500}
                  defaultValue={execution.nextSteps ?? ""}
                />
              </label>
              <label>
                Risks
                <textarea
                  name="risks"
                  maxLength={1500}
                  defaultValue={execution.risks ?? ""}
                />
              </label>
              <fieldset>
                <legend>Products</legend>
                <p>Moveworks (required)</p>
                {editor.products
                  .filter(({ id }) => id !== "moveworks")
                  .map((product) => (
                    <label key={product.id}>
                      <span>
                        <input
                          type="checkbox"
                          name="productIds"
                          value={product.id}
                          defaultChecked={detail.products.some(
                            ({ id }) => id === product.id,
                          )}
                        />{" "}
                        {product.name}
                      </span>
                    </label>
                  ))}
              </fieldset>
              {criteria.map(({ key, data }, index) => (
                <fieldset key={key}>
                  <legend>Criterion {index + 1}</legend>
                  <label>
                    Criterion
                    <input
                      required
                      maxLength={1500}
                      value={data.text}
                      onChange={(event) =>
                        change(key, { text: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    Target
                    <input
                      maxLength={1500}
                      value={data.target ?? ""}
                      onChange={(event) =>
                        change(key, { target: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    <span>
                      <input
                        type="checkbox"
                        checked={data.mandatory}
                        onChange={(event) =>
                          change(key, { mandatory: event.target.checked })
                        }
                      />{" "}
                      Required
                    </span>
                  </label>
                  <label>
                    Result
                    <input
                      maxLength={1500}
                      value={data.result ?? ""}
                      onChange={(event) =>
                        change(key, { result: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    Evidence
                    <textarea
                      maxLength={1500}
                      value={data.evidence ?? ""}
                      onChange={(event) =>
                        change(key, { evidence: event.target.value })
                      }
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setCriteria((rows) =>
                        rows.filter((row) => row.key !== key),
                      )
                    }
                  >
                    Remove criterion {index + 1}
                  </button>
                </fieldset>
              ))}
              <button
                type="button"
                disabled={criteria.length >= 50}
                onClick={() =>
                  setCriteria((rows) => [
                    ...rows,
                    { key: crypto.randomUUID(), data: blankCriterion },
                  ])
                }
              >
                Add criterion
              </button>
              <button type="submit" disabled={action.busy}>
                Save execution
              </button>
              {action.notice}
            </form>
          </details>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const reason = String(
                new FormData(event.currentTarget).get("reason"),
              );
              risk.submit(async () => {
                update(
                  await api<PovDetail>(`${endpoint}/risk`, undefined, {
                    method: "PUT",
                    body: { reason },
                  }),
                );
                return "Manual risk escalation saved.";
              });
            }}
          >
            <label>
              Escalation reason
              <textarea
                name="reason"
                required
                maxLength={1500}
                defaultValue={editor.manualRiskReason ?? ""}
              />
            </label>
            <button type="submit" disabled={risk.busy}>
              Flag POV at risk
            </button>
            {editor.manualRiskReason && (
              <button
                type="button"
                disabled={risk.busy}
                onClick={() =>
                  risk.submit(async () => {
                    update(
                      await api<PovDetail>(`${endpoint}/risk`, undefined, {
                        method: "PUT",
                        body: { reason: null },
                      }),
                    );
                    return "Manual escalation cleared. Automated risks may remain.";
                  })
                }
              >
                Clear escalation
              </button>
            )}
            {risk.notice}
          </form>
        </>
      )}
    </section>
  );
}

const eventLabels: Record<string, string> = {
  pov_registered: "POV registered",
  staffing_changed: "Staffing changed",
  contributor_changed: "Contributor changed",
  pov_closed: "POV closed",
  execution_changed: "Execution updated",
  effort_saved: "Daily effort saved",
  risk_changed: "Manual risk changed",
  environment_linked: "Environment linked",
};
export function Activity({ detail }: { detail: PovDetail }) {
  if (detail.access !== "full") return null;
  return (
    <section aria-label="POV activity">
      <h2>Activity</h2>
      {detail.activity.length ? (
        <ol>
          {detail.activity.map((event) => (
            <li key={event.id}>
              <strong>
                {eventLabels[event.kind] ?? event.kind.replaceAll("_", " ")}
              </strong>{" "}
              · {event.actorName ?? "System"} ·{" "}
              <time dateTime={event.occurredAt}>
                {event.occurredAt.slice(0, 16).replace("T", " ")} UTC
              </time>
              {event.reason && <p>{event.reason}</p>}
              {(event.kind === "staffing_changed" ||
                event.kind === "contributor_changed") && (
                <p className="registry-audit">
                  Before: {JSON.stringify(event.before)}
                  <br />
                  After: {JSON.stringify(event.after)}
                </p>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p>No recorded activity.</p>
      )}
    </section>
  );
}
