# POV Operations Platform

The loopback workspace combines a scoped POV registry, staffing, effort, notifications, staged source reconciliation, and reporting. Express serves the React/TypeScript client, same-origin JSON API, and SQLite health check. Offline fixture mode requires no external providers.

## Workspace controls

The default landing page follows the selected view: Executive opens Reporting, SE manager opens Team workspace, Solutions engineer opens My workspace, and Administrator opens Integrations. Existing authorized deep links and the `/povs` alias remain available. Shared sign-in starts in the Executive report; changing views opens that role's landing page.

Reporting leads with known active opportunity value, active POVs, active risk and decided technical win rate. The cards retain the existing metric definitions and drill-downs, show cohort counts, and pair abbreviated currency with exact values. The leadership attention list shows up to five active, at-risk POVs from the same scoped and filtered current cohort, ordered by evaluation name. It does not apply historical date bounds to the current snapshot. POV headers show lifecycle separately from health, current accountability, authorized CRM facts, target dates and server-evaluated execution signals. Shared health/lifecycle badges and UTC date, USD currency, number and percentage formats keep registry, reporting and detail displays consistent.

**My workspace** (`/my-workspace`) lists all POVs in the selected view's authorized scope. Narrow it to **Primary SE** or **Contributor**, combine search/lifecycle/type/health filters, and review personal effort and notifications on the same page. `/povs` remains a compatible entry point with the same query filters; POV detail and API URLs are unchanged. Managers and executives retain **Team workspace**.

The bottom **Register a POV** form starts collapsed and uses eligible existing opportunities. Detail pages group the existing execution, people, effort, source and closure controls without expanding permissions. People choices and additional contributors show their own team metadata, separately from the POV's responsible team. Null practice is omitted; practice identical to the person's team is not repeated. CRM commercial facts remain read-only.

**Reporting** keeps its filters in a compact top disclosure, closed when unused and open for applied selections. Each dimension supports multiple selections, including selections temporarily unavailable in the scoped options. Closing the controls does not clear them; Apply filters keeps every selected value in the URL.

- [Business requirements](<POV_Operations_Business_Requirements (1).md>)
- [Technical plan and approved decisions](docs/technical-plan.md)
- [PurpleSuite integration handoff](docs/purplesuite-integration-handoff.md)
- [Local Agent Readiness baseline](docs/readiness-baseline.md)
- [Opt-in compact Offline demo setup](docs/demo-setup.md)
- [Approved Hybrid mappings and opt-in walkthrough](docs/hybrid-setup.md)
- [Repository instructions](AGENTS.md)

## Run the production build locally

Use Node.js 22.18 or later; use Node 22.x to match CI and the planned hosted runtime. SQLite is included in Node, so no separate database, Docker, or Railway CLI is needed. The `node:sqlite` experimental warning on Node 22 is expected.

In Windows PowerShell, run from this directory:

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd start
```

On other platforms use `npm` in place of `npm.cmd`. Vite builds the client into `dist/client`; Node runs the server TypeScript source directly. No Vite process is needed after building.

Open `http://127.0.0.1:3000`. To rehearse on a fresh database, set `SOURCE_MODE=offline` and `DB_PATH` to a new local SQLite path before `npm.cmd start`:

1. Select **Solutions engineer** and register a distinct Planned POV on the Dispatch Helpdesk opportunity. Moveworks is assigned automatically. This record is separate from the seeded **Lantern Moveworks evaluation**.
2. Select **SE manager**, open **Lantern Moveworks evaluation**, and assign Riley Finch.
3. Select **Administrator** and **Sync Eval Instances**. The first sync links one request containing ServiceNow and Moveworks instances to Lantern. Repeating sync retains the same IDs and adds nothing. Labs uses its separate **Sync Labs** action; the fresh Offline feed has no grants. Staged retirement/replacement arrivals are test-injection scenarios, not public controls.
4. Return to **Solutions engineer**, open the same Lantern POV, record effort and close it. In **Reporting**, drill into the current inventory or closure metrics. On restart, select a view again to see the saved state.
5. On a disposable database only, the administrator can confirm a local reset from **Settings**. It restores the fixed Offline baseline without contacting PurpleSuite.

The Offline baseline is seeded once with anchor `2026-06-15`. The persona switcher is a simulation, not authentication. By default the app mounts the workspace only on a loopback listener and also checks the request hostname before granting workspace access. Explicit hosted demo mode adds shared sign-in before the persona switcher. **Service status** opens `/status`; `/healthz` returns `{"status":"ok"}` when the initialized database is readable, or `503` otherwise. When Railway provides a full commit ID in `RAILWAY_GIT_COMMIT_SHA`, the response also includes it as `commit`. Press Ctrl+C to stop the server.

## Server configuration

The Express process reads the project-root `.env` at startup. Existing process variables take precedence, so the same names work in Railway service variables without uploading an `.env` file. Keep `.env` readable only by your local account and out of Git.

| Variable | Default or requirement |
| --- | --- |
| `SOURCE_MODE` | `offline` by default. `hybrid` is an explicit server setting for authorized integration testing. |
| `HOST` | `127.0.0.1` locally. Non-loopback values mount the workspace only with explicit hosted demo mode. |
| `PORT` | `3000` locally. Inherit Railway's assigned `PORT` when deployed. |
| `DB_PATH` | Defaults to `.data/pov.sqlite` in offline mode and `.data/pov-hybrid.sqlite` in hybrid mode. Set separate paths on the Railway volume, for example `/data/pov-fixtures.sqlite` and `/data/pov.sqlite`. |
| `HOSTED_DEMO` | `false` by default. Only `true` or `false` are accepted. `true` enables shared sign-in and mandatory verified persistent storage. |
| `DEMO_ORIGIN` | Hosted only: exact public HTTPS origin, without credentials, path, query, or fragment. |
| `DEMO_PASSWORD` | Hosted only: server-side shared access code of 32–256 characters, without NUL or newlines. Store as a service secret, never a client variable. |
| `PERSISTENT_DATA_DIR` | Hosted only: absolute path to the mounted persistent volume, for example `/data`. |
| `RAILWAY_VOLUME_MOUNT_PATH` | Hosted only: Railway-provided mount path; must resolve to the same directory as `PERSISTENT_DATA_DIR`. |
| `RAILWAY_GIT_COMMIT_SHA` | Hosted only: set by Railway for GitHub deploys. A 40-character lowercase commit ID is reported by `/healthz` as `commit`; any other value is ignored. |
| `PURPLESUITE_API_BASE_URL` | `https://marketplace.moveworks.com/api/purple-suite`, the verified HTTPS base. |
| `PURPLESUITE_INSTANCE_ID` | The approved synthetic instance ID. Required only in hybrid mode. |
| `PURPLESUITE_API_TOKEN` | The authorized read-only bearer token, without `Bearer `. Required only in hybrid mode. |

Offline mode needs no `.env`. Keep `SOURCE_MODE=offline` until read-only access and live testing are approved. Explicit Hybrid mode uses a separate database, never falls back to fixtures, and only reads PurpleSuite after an administrator triggers the corresponding sync. Startup checks configuration format, not provider access or token scope. Fresh Hybrid POV registration also needs approved staffing mappings for the accepted CRM opportunity IDs; it does not use Offline fixture mappings. Never put credentials in chat, shell commands, `.env.example`, `VITE_*` variables, or CI.

Vite does not load dotenv files or expose custom environment variables to the client. The npm build, client dev, and automated test commands remove PurpleSuite and hosted access variables before starting their tools. Tests force offline mode and skip local `.env`.

The default SQLite files and their sidecars are ignored by Git. Startup refuses to open a database for the other mode and preserves existing data. Tests use temporary databases.

### Hosted demonstration gate

Hosted mode requires an explicit absolute `DB_PATH` inside the volume. Before opening SQLite, startup checks Linux mount metadata, rejects root/ephemeral or mismatched paths and symlink escapes, and writes, flushes, and removes a probe. A writable directory alone is not a verified volume. The configured volume directory and database parent must already exist. Offline and Hybrid databases must remain separate.

The only anonymous hosted endpoint is `/healthz`, which returns only status and the deployed commit ID; `/sign-in` provides shared access without revealing configuration. UI, assets, JSON, and persona selection require a shared session. Sessions use secure, HTTP-only, same-site cookies, expire after eight hours, and are revoked on sign-out. Persona cookies are bound to their shared session, so they cannot restore access after sign-out. Failed logins do not echo the access code. A process-wide limit permits ten sign-in attempts per minute, including successful attempts; later attempts receive `429`. This can temporarily lock out all demonstration users.

This is a single-replica demonstration gate, not enterprise identity or per-user audit. Sessions and throttling are held in memory; restart invalidates all sessions. Do not run multiple replicas without replacing that state with a coordinated session store.

The deployment assumption is one Railway TLS-terminating proxy hop, with direct service ingress unavailable and the edge replacing `X-Forwarded-Proto` with exactly `https`. The guard checks the raw Host against `DEMO_ORIGIN`, rejects forwarded protocol lists and cross-site requests, and requires the exact Origin for mutations, sign-in, and sign-out. Do not deploy behind a different proxy chain without validating or changing this boundary. Actual Railway volume, HTTPS, redeploy persistence, and approved synthetic Hybrid provider checks remain deployment acceptance gates; local tests do not prove them.

## Develop locally

### Plan-backed local cohort

The [plan workspace contract](docs/plan-workspace-contract.md) describes explicit same-opportunity plan selection and safe local scope/criteria application. Practice labels belong to contributors, not responsible teams.

For an approved disposable Hybrid database containing exactly 24 accepted plans across 23 opportunities and an empty registry, set an absolute local `DB_PATH`, `SOURCE_MODE=hybrid` and `HOSTED_DEMO=false`, then run `node scripts/plan-backed-setup.mjs --confirm-local <new-absolute-outcome.json>`. The command uses the reviewed staffing manifest and normal role-authorized registration, staffing, contributor, plan, effort, risk and closure use cases. It creates 24 CRM-named POVs, one genuinely planless, with a 12/12 primary-only/contributor split. Its 11 closures fall on different weekdays between 3 and 66 days before the cohort date. The three Technical Wins carry fictional readout evidence (two acknowledgments received, one pending) that is not derived from the source plans. Each closed POV records its registration, plan, environment, execution and closure steps on its own dates, so its activity feed and recorded closure time follow that calendar; open POVs use the cohort time. Losses record one missed success criterion, and each loss, inconclusive result and cancellation has its own fictional reason. Synthetic Eval Instance and Labs environments are provisioned two days before each POV's planned start, and syncs and resets derive the same dates. It refuses existing POVs and hosted execution, does not sync or call providers, and never resets an existing workspace. The isolated cohort uses `config/plan-backed-staffing.json` (v2) and applies Moveworks/Core/AI Foundry directory changes only during this explicit setup. Normal Hybrid setup/reset retains `config/hybrid-staffing.json` (v1), existing directory rows and Devon's Observatory membership. All guards, directory changes, mappings and cohort writes share one transaction. The command reserves a new outcome file first and writes it before committing; an invalid output path leaves the registry unchanged.

After `npm.cmd ci`, run `npm.cmd run dev` for the Express server and `npm.cmd run dev:client` in a second terminal for Vite. Open the local URL printed by Vite, normally `http://127.0.0.1:5173`. Vite proxies `/api` and `/healthz` to Express. If you change the backend port (including in `.env`), set `$env:PORT` to the same port in the Vite terminal before running `npm.cmd run dev:client`. Put client code in `client/` and shared JSON types in `src/contracts/`.

## Readiness checks

Readiness CI runs on Linux and Node 22 for pull requests to main and pushes to main. It uses the npm lockfile and runs type checking, offline tests, the production build, linting, and formatting validation without repository or provider secrets.

Use `npm.cmd run lint` and `npm.cmd run format:check` locally in addition to install, type check, test, and build. `npm.cmd run format` applies the shared two-space, LF formatting to the client, server, scripts, tests, and tooling configuration. These commands do not change the strict TypeScript settings.

The separate Droid workflows use the Factory GitHub App and the `FACTORY_API_KEY` Actions secret. Same-repository, non-draft PRs to main receive a shallow automatic security review, not an automatic general code review. Once the command workflow is on main, an authorized user can request a general review with `@droid review` in a top-level PR comment. The standard CI workflow does not use the review secret.
