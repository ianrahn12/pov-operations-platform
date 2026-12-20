# Compact Offline demo setup

Use `npm run demo:setup -- --confirm-disposable` only on a deliberately disposable, initialized Offline workspace. It prepares six labeled fictional POVs through normal Sources and Registry use cases. It never automatically resets or migrates the target database, changes CRM facts, contacts providers, or adds an HTTP endpoint.

## Local setup

Use Node 22.18+ within 22.x. Choose a new absolute SQLite path, not your working data. Run from the repository root:

```powershell
npm.cmd ci
npm.cmd run build
$env:SOURCE_MODE = 'offline'
$env:DB_PATH = Join-Path $env:TEMP 'pov-demo\workspace.sqlite'
$env:HOST = '127.0.0.1'
$env:PORT = '0'
npm.cmd start
```

Wait for the ordinary app to initialize its fixed baseline, then stop it with Ctrl+C. Do not advance sources, staff, or edit the baseline before setup. In the same shell:

```powershell
npm.cmd run demo:setup -- --confirm-disposable
npm.cmd start
```

On Linux/macOS, use `npm` and explicit `export SOURCE_MODE=offline` / `export DB_PATH=/absolute/disposable/workspace.sqlite` instead of PowerShell syntax. The command reads **process variables only**, not a local dotenv file or the normal default DB path.

The build creates `dist/demo-build.json`, embedding the compatible application/setup version. Ship it with the application source, scripts, fixtures and client build. Setup validates that manifest and the initialized schema/modes; it does not require Git or Git metadata.

Select **SE Executive · Avery Wren**, then Reporting with no date filters. Expected cohorts:

| Measure | Expected |
| --- | --- |
| Decided Technical Win rate | 75%, 3 of 4 |
| Resolved commercial conversion | 50%, 1 of 2; one pending |
| Current active inventory | 2, one on track and one at risk |
| Recorded effort | 840 minutes, 14 hours |
| Unique active opportunity value | $200,000 |
| Recorded closed-won value | $82,500 |

Kite remains CRM Won, Orbit Lost, and Lantern Pending. Historical closures use June 2026; active dates use the first setup's UTC day. The only additional source record is the labeled fictional Labs grant `compact-demo-orbit-grant-v1`, using the accepted Orbit relationship and independent engagement evidence. All POVs retain Moveworks. Honest source ambiguity/incompleteness remains visible.

## Railway / hosted service

Run only after the hosted access and persistent-storage guards are composed into the deployed build. A build without those guards **refuses hosted setup**.

1. Build and initialize the normal Offline service against its verified mounted volume. Keep the existing hosted origin, access password and mount variables unchanged.
2. Arrange a maintenance window with no concurrent workspace edits or syncs. Ensure only one setup command runs. This command's lock serializes setup commands, not the web service.
3. Open the approved Railway **service container shell/exec**, inside the running service environment with the actual mounted volume. A local `railway run` that only injects variables is **not** an equivalent mounted environment.
4. From the deployed application directory, run:
   ```sh
   npm run demo:setup -- --confirm-disposable
   ```
   The service environment must explicitly provide `SOURCE_MODE=offline`, absolute `DB_PATH`, `HOSTED_DEMO=true`, `DEMO_ORIGIN`, `DEMO_PASSWORD`, `PERSISTENT_DATA_DIR` and `RAILWAY_VOLUME_MOUNT_PATH`. Do not print or copy the password.
5. Setup calls the **same** `verifyPersistentStorage` function as hosted startup before opening the DB. Invalid/missing hosted configuration, unavailable validator, wrong mount, or outside-volume DB path refuses writes. Do not bypass that refusal.
6. End maintenance and check the normal Reporting page. No deployment, Railway execution or successful mounted-volume test is implied by these instructions.

No remote mutation endpoint, Hybrid support, external configuration change or provider call is part of setup.

## Replay, refusal and reset

An exact unchanged replay returns `status: unchanged` without syncs, effort edits, history entries or marker writes. The versioned checkpoint lives in existing `app_metadata`, not a sidecar that can drift from the database.

Only the fixed baseline or a matching prior setup state is accepted. Changed domain data, authoritative facts, staffing, rules, incompatible checkpoint, or an unrecognized/partial setup is refused without automatic cleanup. Transient notification reads and sync-attempt bookkeeping do not count as domain edits. The live scenario expires after seven UTC days; it is never silently redated.

For a refresh, use the app's existing **Administrator → Settings → confirmed reset** as a separate, deliberate destructive action. Reset clears the demo checkpoint and restores the original fixed baseline: one Planned Lantern POV, zero Labs grants, staged revision zero. Stop concurrent edits and rerun setup afterward. There is deliberately no `--reset` setup flag.

Each existing mutation keeps its normal transaction. The whole multi-use-case setup is not one transaction: an unexpected failure can leave a partial scenario. Inspect it and use the separately confirmed normal reset before retrying; setup will not adopt or erase partial data. A crash may leave `DB_PATH.demo-setup.lock`; verify the prior setup process is stopped before manually removing that lock.
