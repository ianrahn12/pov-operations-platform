# POV Operations Platform

Local foundation for the POV Operations Platform MVP. Express serves a React/TypeScript client built with Vite, a same-origin bootstrap API, and a SQLite-backed health check in one process. The scaffold does not yet implement the registry, persona switching, source adapters, reconciliation, reporting, or deployment.

- [Business requirements](<POV_Operations_Business_Requirements (1).md>)
- [Technical plan and approved decisions](docs/technical-plan.md)
- [PurpleSuite integration handoff](docs/purplesuite-integration-handoff.md)
- [Local Agent Readiness baseline](docs/readiness-baseline.md)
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

Open `http://127.0.0.1:3000`. The React page reads the SQLite initialization timestamp from `GET /api/bootstrap`; **View service status** opens `/status` on the same server. **Check database health** opens `/healthz`, which returns `{"status":"ok"}` when the initialized database is readable, or `503` with `{"status":"unavailable"}` otherwise. The probe exposes only status. Press Ctrl+C to stop the service.

## Server configuration

The Express process reads the project-root `.env` at startup. Existing process variables take precedence, so the same names work in Railway service variables without uploading an `.env` file. Keep `.env` readable only by your local account and out of Git.

| Variable | Default or requirement |
| --- | --- |
| `SOURCE_MODE` | `offline` by default. `hybrid` is an explicit server setting for authorized integration testing. |
| `HOST` | `127.0.0.1` locally. Use `0.0.0.0` on Railway once deployment is approved. |
| `PORT` | `3000` locally. Inherit Railway's assigned `PORT` when deployed. |
| `DB_PATH` | Defaults to `.data/pov.sqlite` in offline mode and `.data/pov-hybrid.sqlite` in hybrid mode. Set separate paths on the Railway volume, for example `/data/pov-fixtures.sqlite` and `/data/pov.sqlite`. |
| `PURPLESUITE_API_BASE_URL` | `https://marketplace.moveworks.com/api/purple-suite`, the verified HTTPS base. |
| `PURPLESUITE_INSTANCE_ID` | The approved synthetic instance ID. Required only in hybrid mode. |
| `PURPLESUITE_API_TOKEN` | The authorized read-only bearer token, without `Bearer `. Required only in hybrid mode. |

On a clean local checkout, copy `.env.example` to `.env` **only if `.env` does not already exist**. Open `.env` in a local editor and put the values after `PURPLESUITE_INSTANCE_ID=` and `PURPLESUITE_API_TOKEN=`. Don't paste credentials into chat, shell commands, `.env.example`, `VITE_*` variables, or CI. Keep `SOURCE_MODE=offline` until the read-only credential and live testing are approved. Startup checks configuration format, not provider access or token scope. The scaffold does not call PurpleSuite in either mode; a live adapter smoke is separate.

Vite does not load dotenv files or expose custom environment variables to the client. The npm build, client dev, and automated test commands remove PurpleSuite variables before starting their tools. Tests force offline mode and skip local `.env`.

The default SQLite files and their sidecars are ignored by Git. Startup refuses to open a database for the other mode and preserves existing data. Tests use temporary databases. Keep the scaffold local; the hosted MVP access gate and Railway mount checks are not implemented yet.

## Develop locally

After `npm.cmd ci`, run `npm.cmd run dev` for the Express server and `npm.cmd run dev:client` in a second terminal for Vite. Open the local URL printed by Vite, normally `http://127.0.0.1:5173`. Vite proxies `/api` and `/healthz` to Express. If you change the backend port (including in `.env`), set `$env:PORT` to the same port in the Vite terminal before running `npm.cmd run dev:client`. Put client code in `client/` and shared JSON types in `src/contracts/`.

## Readiness checks

Readiness CI runs on Linux and Node 22 for pull requests to main and pushes to main. It uses the npm lockfile and runs type checking, offline tests, the production build, linting, and formatting validation without repository or provider secrets.

Use `npm.cmd run lint` and `npm.cmd run format:check` locally in addition to install, type check, test, and build. `npm.cmd run format` applies the shared two-space, LF formatting to the client, server, scripts, tests, and tooling configuration. These commands do not change the strict TypeScript settings.

The separate Droid workflows use the Factory GitHub App and the `FACTORY_API_KEY` Actions secret. Same-repository, non-draft PRs to main receive a shallow automatic security review, not an automatic general code review. Once the command workflow is on main, an authorized user can request a general review with `@droid review` in a top-level PR comment. The standard CI workflow does not use the review secret.
