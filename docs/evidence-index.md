# Panel evidence index

Update this index as work happens. For each completed milestone, record the date, commit or workspace state, actual outcome, and a link to the run, report, PR, or sanitized artifact. Keep credentials and private record contents out of evidence. Planned, skipped, blocked, and simulated activities are not completed Factory milestones.

| Milestone | Observed status | Capture next |
| --- | --- | --- |
| Plan and architecture | Final functional refinements approved on 2026-12-19. The [approved operational decisions](technical-plan.md#approved-operational-decisions) cover cancellation before assignment, contributor access, Technical Win evidence and effort attribution. The stack, source strategy and release gates are unchanged. | Surface material changes for approval; no functional decision blocks the scaffold. |
| GitHub bootstrap | Publication approved. Private [repository](https://github.com/ianrahn12/pov-operations-platform), push permission, Git author and matching origin fetch/push URLs verified. Authenticated origin had no refs at preflight. | Verify the published bootstrap SHA, trusted main configuration, and first CI run. |
| Agent Readiness and improvements | [Local scaffold baseline](readiness-baseline.md) recorded. Formal Factory assessment not run. | Actual initial and follow-up report links, observed gaps, fix PR or commit, and changes in the findings. |
| Factory Workstream | Not started. | Workstream link, Tasks and Agents evidence, handoffs and Workstream PRs. |
| Tests and build | [Local React production scaffold verified](#local-react-production-scaffold). The publication preflight passed type checking, 9/9 tests, Vite build and an isolated offline production restart smoke. | Business test counts, Linux CI links, and integrated local/hosted end-to-end results. |
| Droid Code Review and remediation | Not run; no PR review or findings yet. | Actual PR review link, findings or clean result, remediation commits, re-check output, and resolved findings. |
| Merge | No merged PR. | Merged PR link, merge SHA, checks and review status. |
| Headless Droid CLI | [Local synthetic preflight passed](#installed-cli-preflight). | CI evidence is separate from this probe. |
| Business Logic Assurance Agent | Workflow not yet implemented; no CI runs. | For **both** trusted main `push` and `workflow_dispatch`, link the run and its sanitized output; record event, SHA, CLI version, exit status and disposition, including failures/skips. |
| Hybrid source integration | The [verified handoff](purplesuite-integration-handoff.md) records the synthetic read contract and mappings. The inspected PAT can write. No authorized read-only credential, live adapter or local or hosted live smoke has been verified in the build. | Confirm read-only access, then record mode, success/errors, counts, cross-source checks, unchanged replay and local-only reset for each actual local and hosted run. Record fixture-only results separately. |
| Railway deployment | No deployment or accessible project verified. | Generated HTTPS URL, deployed SHA, health status, end-to-end and reset results, and an observed marker retained across redeploy. |

## Local React production scaffold

Observed on 2026-12-19 in the unpublished Windows workspace using Node 22.23.4 and SQLite 3.53.4. This is scaffold evidence only, not business-rule, Linux CI, or hosted verification.

- `npm.cmd ci --no-fund`, `npm.cmd run typecheck`, `npm.cmd test` (3/3), and `npm.cmd run build` finished with exit 0 on the final scaffold. Vite 8.4.4 emitted `dist/client/index.html`, JavaScript and CSS.
- `npm.cmd start` served `/` and `/status` and their built JavaScript and CSS on `127.0.0.1:3000`, all with HTTP 200. An unknown API returned JSON 404; a missing asset returned 404, not the app shell.
- The same-origin `/api/bootstrap` returned the initialization value then stored on disk. `/healthz` returned HTTP 200, `{"status":"ok"}`. A second Express process started against the same temporary SQLite file and returned the unchanged `2026-12-19T05:16:22.031Z` marker with exactly one bootstrap row still on disk.
- The embedded browser rendered “SQLite ready” and the saved marker on the overview and direct status route, with no uncaught browser errors in the healthy check. With the marker temporarily removed from the smoke database, both JSON endpoints returned 503 and React showed the unavailable message. Restoring the marker restored HTTP 200 and the ready view. The browser tab was hidden for capture; screenshot and keyboard interaction were not verified.
- The default Vite development server moved from busy port 5173 to 5174; its shell and both Express proxy routes returned HTTP 200. The local verification servers were stopped. The workspace database was not used for the smoke tests.

The owner separately confirmed the local React screen rendered. In the publication preflight on Node 22.23.4, type check, 9/9 current tests and production build passed. The current offline server entry returned HTTP 200 for the status view, bootstrap API and health endpoint in two fresh processes, preserving the same SQLite initialization marker. This smoke used a temporary database, skipped local `.env` and did not call PurpleSuite.

## Early dependency preflight

| Check | Observed result | Remaining gate |
| --- | --- | --- |
| GitHub API and Actions | Authenticated repo read succeeded: `private: true`, `push: true`, `admin: true`, `default_branch: main`, `size: 0`. Actions API returned `enabled: true`, `allowed_actions: all`. | Publish only with approval. Verify effective protection and required checks on main after bootstrap. |
| Factory GitHub App | The [GitHub installation settings](https://github.com/settings/installations) opened to a sign-in page. The [repository installation API](https://docs.github.com/en/rest/apps/apps#get-a-repository-installation-for-the-authenticated-app) requires GitHub App authentication, not the normal repo CLI credential. Actual installation and repository permissions are unverified. | An authorized admin confirms that the Factory Droid App selects this private repo and has contents read and pull-request write. Verify OIDC/token access with a real code review. |
| Trusted CI and key | No repository-level `FACTORY_API_KEY` or `business-logic-assurance` environment was found. The GitHub account plan could not be confirmed. npm registry metadata lists `@factory/cli` `1.36.1` with Linux x64 and arm64 binaries; no Linux execution tested. | Confirm eligibility for [private branch protection](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches) and [restricted environment secrets](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments). Provision the key in the approved main-only environment and run both triggers. If protections are unavailable, resolve the private repo plan or destination with the owner rather than weaken the gate. |
| Railway connectivity | Windows reached `railway.com:443`; the dashboard opened but did not expose authenticated project or billing controls. No local Railway CLI or token was detected, and Railway was not in the available connectors. | Confirm the approved workspace, authenticated project/volume and billing permissions, spend limit, and Railway GitHub App access to the private repo. Network reachability alone does not verify deployment access. |
| PurpleSuite source access | The [handoff](purplesuite-integration-handoff.md) verifies API reads, mappings and cursor traversal against the synthetic instance. No provider calls were made in this build session. | Verify an authorized read-only credential and continued dataset availability before enabling hybrid mode. Keep CI and Business Logic Assurance independent of live sources. |

## Installed CLI preflight

`droid --version` returned `1.36.1`. Run context: Windows, `CI=true`, an isolated temporary directory containing only a probe prompt and a single synthetic fixture. No `FACTORY_API_KEY` was set in the local process. The probe asked Droid to use `Read` on the fixture and return its exact content, without reading project files. It exercised the planned command flags non-interactively:

```powershell
droid exec --cwd "$PWD" --no-cloud-sync --require-folder-trust --only-tools 'Read,Glob,Grep' --output-format json --file probe.md
```

Actual result, captured from the process exit status and selected JSON fields:

```json
{"started_utc":"2026-12-19T03:30:36Z","exit_code":0,"json_parsed":true,"is_error":false,"duration_ms":5113,"marker_matched":true,"result":"POV_ASSURANCE_CLI_PREFLIGHT: SYNTHETIC_FIXTURE_READ","diagnostic":null}
```

This confirms the installed CLI accepted the flags and returned the synthetic fixture value. It does not validate the application rules, GitHub Actions credentials, or a deployed workflow.
