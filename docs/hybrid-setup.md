# Approved Hybrid staffing and walkthrough setup

These maintenance commands do not activate Hybrid mode, sync providers, or deploy anything. They operate only on an explicitly selected, already initialized Hybrid database. The Offline demo command remains separate.

## Approval and authority

`config/hybrid-staffing.json` records Ian's 2026-12-20 approval of proposal version 1: exactly 36 accepted synthetic Purple CRM opportunities. Eighteen AMS opportunities map to Dispatch SE / Riley Finch; eighteen EMEA/APAC opportunities map to Observatory SE / Devon Star. No Observatory manager is invented. APAC staffing is fictional cross-region coverage, not a change to CRM geography.

Mappings validate the accepted live CRM opportunity/account pair and existing SE/team membership. They populate only separate synthetic staffing defaults, never CRM names, memberships, dimensions, commercial facts, Pages plans, or existing POV assignments (including deliberate unassignment). A provenance label records the approval. All 72 mappings and the stored approval commit together, or none do. Repeating the same set makes no changes. Unrelated mappings and replacement with a different set are refused pending a separately reviewed migration.

## Run deliberately, with no concurrent workspace edits

Build this checkout first. In a maintenance window, export the application's explicit `SOURCE_MODE=hybrid` and **absolute Hybrid `DB_PATH`** in the operator's shell. The command does not load `.env`, choose a default path, initialize a database, or bypass hosted storage checks. Hosted configuration must verify the same mounted persistent volume as startup. Do not display credentials or include them in command arguments.

First, an administrator uses the existing Integrations screen to sync the approved Purple CRM and Pages datasets. Never substitute Offline fixture records in a real Hybrid workspace. Then, from the deployed repository root:

```powershell
npm.cmd run build
npm.cmd run hybrid:setup -- mappings --confirm-approved --actor-id=fixture-admin
```

The supplied actor ID must resolve to an existing administrator in the target database. The local maintenance command assumes OS-level access to that database; it is not a new authentication mechanism. There is no mapping HTTP endpoint and nothing imports automatically at startup.

Next, sync Eval Instances and Labs in Integrations. The required order is **CRM sync → Pages sync → approved mapping import → Eval Instances/Labs sync → population**. Hybrid Eval Instances/Labs sync refuses to run before the saved approval is installed. Discovery snapshots staffing when it creates a Planned POV; later mapping imports and source replays never retroactively change existing POV assignments.

Population requires separate explicit consent:

```powershell
npm.cmd run hybrid:setup -- populate --confirm-synthetic --actor-id=fixture-admin
```

On Linux use `npm` in place of `npm.cmd`. Do not run either command on the preserved Offline fallback database.

## What population creates

The walkthrough creates one separately named engagement per approved opportunity through the normal registration, staffing, execution, effort, risk and closure use cases. Every name, working scope, checklist/evidence and recorded outcome is labeled **Synthetic walkthrough**. It does not interpret source plans as proof of execution or customer acknowledgment.

For the approved 36-row set, the generated cohort has 12 Active, 6 Planned, 6 On Hold, 6 Technical Wins, 6 Technical Losses, 36 effort entries (3,240 minutes), and 6 manual risk flags. Win acknowledgment is **not recorded**, never received. Dates are relative to the UTC preparation day. Moveworks remains required. Both fictional teams receive work; Devon remains outside the four-persona switcher. Use the executive/admin view for both teams; no new manager is granted access.

The entire population operation is one transaction, including normal activity events and alert refreshes. A failure rolls everything back. Conflicting verified staffing, unstaffed earlier discoveries or pre-existing local work is refused, not overwritten. Untouched, staffed Planned POVs discovered from synthetic environments may coexist and are left alone. They are **additional engagements**, not part of the generated 36-row cohort. After the normal Hybrid reset there are currently three such discovered POVs, so subsequent population produces 39 total registry POVs.

Only local working criteria are generated. Source plans and their opportunity-only links stay intact; unknown/ambiguous source links and completeness gaps remain visible. Technical outcomes never change CRM outcomes or claim an actual customer evaluation occurred.

## Replay, reset and recovery

An unchanged same-version setup can be replayed without duplicate POVs, effort, events or closures. It refuses a changed workspace, aged dates (seven days), or a backward clock. Its snapshot is conservative: later accepted source/reconciliation changes can require review even when no user edited execution. It never silently refreshes dates, auto-resets, or overwrites partial/user work.

The existing confirmed admin Hybrid reset clears local walkthrough execution and its marker, restores the **previously imported approved mappings** in the same reset transaction, then regenerates synthetic sources from the retained accepted CRM baseline. It preserves Purple records and sync freshness/checkpoints and makes no provider calls. Invalid saved approvals or mapping validation failures roll back the entire reset. Reset does not automatically repopulate the 36 engagements; the separate population consent is required again.

For an error, preserve the database and inspect the safe error, build version and target mode. Do not delete a running operation's `.hybrid-setup.lock`, change modes on the same file, edit provider data, or use reset as unapproved recovery. Keep the existing Offline database untouched.

If Eval Instances/Labs already ran before the mapping import, do not expect a replay to staff their existing POVs. Review and assign those POVs through the normal registry flow, or separately approve the destructive admin reset after reviewing local work. Import mappings before that reset so regenerated discoveries receive staffing. Population never performs this recovery automatically.
