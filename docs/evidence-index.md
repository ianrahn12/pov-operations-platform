# Panel evidence index

Update this index as work happens. For each completed milestone, record the date, commit or workspace state, actual outcome, and a repository-relative link to a sanitized artifact or the identifier of an authenticated run, report, or PR. Keep credentials, private links, and private record contents out of committed evidence. Planned, skipped, blocked, and simulated activities are not completed Factory milestones.

| Milestone | Observed status | Capture next |
| --- | --- | --- |
| Plan and architecture | Final functional refinements approved on 2026-12-19. The [approved operational decisions](technical-plan.md#approved-operational-decisions) cover cancellation before assignment, contributor access, Technical Win evidence and effort attribution. The stack, source strategy and release gates are unchanged. | Surface material changes for approval; no functional decision blocks the scaffold. |
| GitHub bootstrap | Published to private main on 2026-12-19 UTC. The [published SHA](factory-readiness-summary.md#github-publication-and-checks) was verified against GitHub. | Keep main protected and use PRs for changes. |
| Agent Readiness and improvements | The [formal Factory comparison](factory-readiness-summary.md) records 22 passing criteria at bootstrap and 27 after PR #1. Later official Level 3 reports recorded 31/74 at the PR #14 merge and 34/74 after [PR #15](https://github.com/ianrahn12/pov-operations-platform/pull/15) added CODEOWNERS and issue and PR templates; see the [verified comparison](evidence/readiness-comparison.md). The [local scaffold baseline](readiness-baseline.md) is separate. | Track remaining gaps and record only verified improvements. |
| Factory Workstream | Workstream lanes built the MVP. [PR #6](https://github.com/ianrahn12/pov-operations-platform/pull/6) merged the integrated MVP from `workstream/final-integration`, and [PR #12](https://github.com/ianrahn12/pov-operations-platform/pull/12) later shipped the workspace, source and reporting upgrade. [Workstream roles and completed work](evidence/local-review-and-workstreams.md#workstream-roles-and-completed-work) records what each lane delivered. | Record later Workstream PRs here. |
| Tests and build | [Local React production scaffold verified](#local-react-production-scaffold). The required **Node 22 checks** job runs type checking, offline tests, the production build, linting and formatting validation on Linux for pull requests and pushes to main. On 2026-12-22 UTC it passed on main at `f544c8b` (PR #22), with both test runs passing (122/122 and 11/11) in [run 50945056257](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50945056257). | Integrated local and hosted end-to-end results. |
| Droid Code Review and remediation | When PR #1 added the workflow, it [skipped review](factory-readiness-summary.md#droid-review-and-remaining-gaps). Since then, the [shallow automatic security review](../.github/workflows/droid-review.yml) has posted a summary on every PR from #2 to #22, and each reported no issues and no security findings (read 2026-12-22 UTC). It isn't a required check, so it can't block a merge. Separately, a local Droid reviewer found 11 issues before PR #12 merged; see [findings and changes](evidence/local-review-and-workstreams.md#findings-and-changes). | Record findings, fixes and re-checks whenever a review reports issues. |
| Merge | PR #1 merged under the approved [one-time manual bootstrap exception](factory-readiness-summary.md#github-publication-and-checks). PRs #2 to #20 and #22 have merged since. As of 2026-12-22 UTC, main requires a pull request and a passing, up-to-date **Node 22 checks** result, and the rules apply to administrators. | Record later merges with their SHA, checks, and review outcome. |
| Headless Droid CLI | [Local synthetic preflight passed](#installed-cli-preflight). | CI evidence is separate from this probe. |
| Business Logic Assurance Agent | Runs on every main push and on manual dispatch, including a manual broken-rule test. Published results, rejected reports and broken-rule runs are recorded in [hosted and headless evidence](evidence/hosted-and-headless.md#business-logic-assurance). | For later runs, link the run and record event, SHA, CLI version, exit status and disposition, including failures/skips. |
| Hybrid source integration | The [verified handoff](purplesuite-integration-handoff.md) records the synthetic read contract and mappings. The PurpleSuite token can read and write, and the app's [PurpleSuite client](../src/sources/purple/transport.ts) only sends GET requests, so edits stay in the app. [PR #6](https://github.com/ianrahn12/pov-operations-platform/pull/6) added the Purple CRM and Purple Pages adapters, and [PR #10](https://github.com/ianrahn12/pov-operations-platform/pull/10) added approved Hybrid staffing mappings. No local or hosted live smoke result is recorded here. | Record mode, success/errors, counts, cross-source checks, unchanged replay and local-only reset for each actual local and hosted run. Record fixture-only results separately. |
| Railway deployment | Live at the [hosted URL](https://pov-operations-platform-production.up.railway.app). Since 2026-12-21 the health endpoint reports the deployed commit; see [hosted and headless evidence](evidence/hosted-and-headless.md#hosted-application). | End-to-end and reset results, and an observed marker retained across redeploy. |

## Local React production scaffold

Observed on 2026-12-19 in the unpublished Windows workspace using Node 22.23.4 and SQLite 3.53.4. This is scaffold evidence only, not business-rule, Linux CI, or hosted verification.

- `npm.cmd ci --no-fund`, `npm.cmd run typecheck`, `npm.cmd test` (3/3), and `npm.cmd run build` finished with exit 0 on the final scaffold. Vite 8.4.4 emitted `dist/client/index.html`, JavaScript and CSS.
- `npm.cmd start` served `/` and `/status` and their built JavaScript and CSS on `127.0.0.1:3000`, all with HTTP 200. An unknown API returned JSON 404; a missing asset returned 404, not the app shell.
- The same-origin `/api/bootstrap` returned the initialization value then stored on disk. `/healthz` returned HTTP 200, `{"status":"ok"}`. A second Express process started against the same temporary SQLite file and returned the unchanged `2026-12-19T05:16:22.031Z` marker with exactly one bootstrap row still on disk.
- The embedded browser rendered “SQLite ready” and the saved marker on the overview and direct status route, with no uncaught browser errors in the healthy check. With the marker temporarily removed from the smoke database, both JSON endpoints returned 503 and React showed the unavailable message. Restoring the marker restored HTTP 200 and the ready view. The browser tab was hidden for capture; screenshot and keyboard interaction were not verified.
- The default Vite development server moved from busy port 5173 to 5174; its shell and both Express proxy routes returned HTTP 200. The local verification servers were stopped. The workspace database was not used for the smoke tests.

The owner separately confirmed the local React screen rendered. In the publication preflight on Node 22.23.4, type check, 9/9 current tests and production build passed. The current offline server entry returned HTTP 200 for the status view, bootstrap API and health endpoint in two fresh processes, preserving the same SQLite initialization marker. This smoke used a temporary database, skipped local `.env` and did not call PurpleSuite.

## Early dependency preflight

These observations predate publication and readiness remediation. See the [readiness summary](factory-readiness-summary.md) for the verified follow-up.

| Check | Observed result | Follow-up |
| --- | --- | --- |
| GitHub API and Actions | Before publication, authenticated GitHub access confirmed private visibility, an empty remote, push and admin permission, and enabled Actions. | Publication, main protection, and the required CI check were subsequently verified. |
| Factory GitHub App | Preflight could not verify installation through the normal GitHub CLI credential. The owner later confirmed App access to the private repository. | Verify App authentication and posting on a real PR review. |
| Trusted CI and key | Preflight found no repository review key or restricted assurance environment. The repository review key was subsequently verified by name only. | For Business Logic Assurance, verify the protected main and restricted environment gates before configuring or running a secret-bearing workflow. |
| Railway connectivity | Windows reached `railway.com:443`; the dashboard opened but did not expose authenticated project or billing controls. No local Railway CLI or token was detected, and Railway was not in the available connectors. | Confirm the approved workspace, authenticated project/volume and billing permissions, spend limit, and Railway GitHub App access to the private repo. Network reachability alone does not verify deployment access. |
| PurpleSuite source access | The [handoff](purplesuite-integration-handoff.md) verifies API reads, mappings and cursor traversal against the synthetic instance. No provider calls were made in this build session. | PurpleSuite's standard instance token can read and write, and the app only sends GET requests; see Hybrid source integration above. Verify continued dataset availability before enabling hybrid mode, and keep CI and Business Logic Assurance independent of live sources. |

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
