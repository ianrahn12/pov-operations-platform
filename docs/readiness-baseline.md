# Agent Readiness: local baseline

**Historical local baseline, not a formal Factory report.** The local scaffold was running and verified before this inspection. The [Factory `/readiness-report` command](https://docs.factory.com/agent-readiness/readiness-report) requires a Git repository with an `origin` and stores the report in Factory. At the time of this inspection, local main had no commits or remotes. No Factory readiness level is claimed here.

This file records the initial baseline. See the [panel evidence index](evidence-index.md) for later access and CLI checks.

| Signal | Observed at the scaffold |
| --- | --- |
| Runtime and install | Node 22.23.4 with embedded SQLite 3.53.4 works on Windows. The PATH also has Node 26.15.0; use 22.x for release parity. The npm registry responded and `npm.cmd ci --ignore-scripts --no-fund --no-audit` installed from `package-lock.json`. No database daemon or Docker is needed. |
| Setup and validation | `README.md` documents start, type check, tests and the default DB path. `npm.cmd run typecheck` passed; `npm.cmd test` passed 2/2 tests for DB reopen and real HTTP, including a 503 when DB initialization metadata is absent. There is no compilation step or separate linter yet. |
| Runtime smoke | `npm.cmd start` listened on `127.0.0.1:3000`. The Factory browser rendered the styled page and showed `/healthz` returning `{"status":"ok"}`. The keyboard driver reported a CDP error even though the browser reached the endpoint, so this is not a clean keyboard validation. A second server process returned HTTP 200 and the same SQLite bootstrap row. Both test servers were stopped. |
| Agent guidance and data boundary | Root `AGENTS.md` records scope, synthetic-only data, ID matching, cohort rules and validation expectations. `git check-ignore` confirmed the default SQLite file and WAL, `.env`, dependencies and coverage artifacts are ignored. No employer records or live integrations were added. |
| Version control and CI | Git and an authenticated GitHub CLI are present. Git could not resolve a commit author. No remote, CI workflow, Workstream, Droid Review, headless run, or hosted deployment exists yet. GitHub repository permissions and Railway access/billing have not been verified. |

## Close the gaps in order

1. Confirm the GitHub repository owner, destination, visibility and publication approval. Configure a valid Git author on this machine. Get approval to store the Factory report and enable the Factory and Railway GitHub integrations for that repository.
2. Review the exact files, publish the approved bootstrap, and open that repository in Factory Desktop. Run `/readiness-report` there and save its actual result and prioritized gaps. Do not use a placeholder remote.
3. Add the deterministic GitHub checks and documented merge/review guardrails in the [technical plan](technical-plan.md). Confirm that a clean checkout runs on Windows and the Node 22 Linux runner. Add lint or other tooling if the formal report identifies a meaningful gap.
4. Re-run the formal report after improvements. Preserve before/after links and the observed validation results. Test business flows, headless assurance and Railway persistence once those parts exist.
