# POV operations platform: review README

## Evidence

| Part 3 area | One-line claim | Click to validate |
| --- | --- | --- |
| What I built | A POV operations workspace for SEs, managers and executives, connecting execution to reporting. | [Business requirements](<../POV_Operations_Business_Requirements (1).md>), [application PR #12](https://github.com/ianrahn12/pov-operations-platform/pull/12) |
| Plan | The business problem became a modular design, source-authority rules and a phased delivery plan. | [Technical plan](technical-plan.md), [plan workspace contract](plan-workspace-contract.md) |
| Build and ship | Code/tests and merged PRs are delivered; the hosted app responds and its health check reports the deployed commit. | [Code and tests](https://github.com/ianrahn12/pov-operations-platform/tree/df6df072a20cd9fcc46db8a8dd59b90e5a10984e), [main CI](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50724025277), [merged PR #17](https://github.com/ianrahn12/pov-operations-platform/pull/17), [live health](https://pov-operations-platform-production.up.railway.app/healthz), [hosted evidence](evidence/hosted-and-headless.md) |
| Agent Readiness | Official Level 3 results improved from 31/74 to 34/74, supporting clearer ownership and reproducible changes. | [Reports and comparison](evidence/readiness-comparison.md), [guardrails PR #15](https://github.com/ianrahn12/pov-operations-platform/pull/15) |
| Droid code review | Local Droid review found and rechecked fixes; GitHub Droid PR reviews reported no findings. | [Local findings/fixes](evidence/local-review-and-workstreams.md), [actual PR review](https://github.com/ianrahn12/pov-operations-platform/pull/12#issuecomment-7893867828) |
| Workstreams | Foundation, sources, workspace, reporting, QA/review and branding roles delivered an integrated goal. | [Roles and completed work](evidence/local-review-and-workstreams.md), [integration PR #12](https://github.com/ianrahn12/pov-operations-platform/pull/12), [branding PR #13](https://github.com/ianrahn12/pov-operations-platform/pull/13) |
| Headless Droid | `droid exec` produced a successful unattended release-impact assessment after main CI, with no person in that run. | [Automatic run](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50676591398), [workflow](../.github/workflows/release-impact.yml), [preserved output and limits](evidence/hosted-and-headless.md) |

GitHub links require read access to the private repository. No Factory dashboard or private Workstream access is needed for this packet.

## Purpose: why I built it

POV work spans CRM opportunities, evaluation plans, provisioning records and day-to-day work tracking. Fragmentation makes it hard for SE leadership to see accountability, effort, success criteria and risks.

I built the platform around the engagement itself. Solutions engineers (SEs) need an execution workspace; managers need staffing and workload visibility; executives need consistent measures traceable to records. Technical success and commercial outcomes remain separate: a successful evaluation is not automatically a won opportunity.

## Where to test

[https://pov-operations-platform-production.up.railway.app](https://pov-operations-platform-production.up.railway.app)

**Password shared separately.**

## How to demo

1. Sign in with the **Access code** and open Executive **Reporting**.
2. Follow a metric into its records and try the filters.
3. Switch to **SE**; inspect a POV's plan, success criteria, staffing, contributors and effort.
4. Switch to **Manager** for team workload and staffing.
5. Switch to **Administrator** to inspect Integrations status, freshness and issues. Sync is optional and requires administrator privileges; status inspection is sufficient.

## What is built

- Personal/team workspaces, search and filters, Primary SE/Contributor views, and eligible SE registration of distinct engagements.
- Traditional and Lab-based execution, scope, criteria, progress, risks and next steps. Explicit Pages plan link/apply protects local edits.
- One accountable primary SE, responsible team, ServiceNow SE and additional contributors, with staffing history and daily own-effort entries.
- Configurable risk rules, in-app alerts, activity history and technical closure evidence with preserved attribution.
- Workload, health, effort, closure and commercial reporting with filtered drill-downs. Every POV includes Moveworks and may include approved ServiceNow products.

Recent merged refinements include [Executive default/reporting presentation](https://github.com/ianrahn12/pov-operations-platform/pull/14), [Access code wording](https://github.com/ianrahn12/pov-operations-platform/pull/16) and [forecast close dates for pending CRM deals](https://github.com/ianrahn12/pov-operations-platform/pull/17). Closed deals retain their actual close-date display.

## Architecture and integration boundaries

A React client talks to a Node/Express server owning authorization, business rules and reporting definitions. SQLite stores execution records and accepted source snapshots. Railway hosts client/server together with persistent storage.

**Real integrations:** Hybrid mode reads the live Purple CRM and Purple Pages APIs using approved synthetic datasets. CRM owns accounts, opportunities and commercial facts; Pages owns source plans/criteria. Administrator-triggered manual pulls update cached snapshots, not streaming data. Failed refreshes preserve accepted data and show stale/error status. App edits write locally, not to PurpleSuite.

**Simulated:** Eval Instances/Labs are operational feeds, not real ServiceNow or Moveworks provisioning. Staffing and selectable users are fictional. Shared access and the user view selector are demo identity, not SSO. Offline fixtures make no PurpleSuite calls.

## How I built it with Factory

Factory Workstreams divided concrete work: foundation established contracts/storage/policy; source reconciliation built readers, snapshots and conflict handling; registry/workspace delivered registration, staffing, effort and closure; reporting linked metrics to records; QA exercised fixtures and HTTP/browser flows; independent review traced defects and rechecked fixes; branding refined sign-in and presentation.

The orchestrator coordinated scope, contracts, integration and approvals. I made product decisions and merged approved changes. Hosted changes required explicit approval. Local review corrections included current-feed updates, safe startup/reset, stable alert identity and plan replay, detailed in the linked evidence.

The headless workflow runs read-only `droid exec` after successful main CI to identify change impact and follow-up checks. The linked substantive run completed unattended, without manual dispatch or rerun. Its judgments are advisory, not certification.

## Key decisions and success measures

Count engagements, not environments; deduplicate commercial value by opportunity. Keep CRM, Pages and local execution authority separate. Enforce permissions on the server, preserve accepted data/manual edits, and expand infrastructure only when justified.

Proposed success measures, not achieved results: clear plans/criteria, complete ownership/execution records, useful workload/effort visibility, timely risk intervention/closure and evidence-backed technical outcomes. SE leadership should agree targets before a pilot.

## Readiness and limitations

Official Agent Readiness remained **Level 3, Standardized**, improving to **34/74 (45.9%)**, with 10 skipped, on merged main fe620e4. CODEOWNERS and intake/review templates added three passing criteria. This measures development readiness, not enterprise acceptance.

Latest main CI passed; PR #17 records 119 passing tests but no browser check. Public health responds and reports the deployed commit. Business Logic Assurance [rated all five rule areas supported on 71eede1](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50729770700), but its validator rejected 6 of its 15 normal reports and all three broken-rule test reports, so it has not yet shown that it catches a broken rule. See [hosted and headless evidence](evidence/hosted-and-headless.md#business-logic-assurance).

New CRM opportunities need an administrator staffing-mapping script before SE registration. Some owners are not selectable; closed-record guards limit title edits.

## Proposed Phase 2

Not implemented or a delivery commitment: real SSO/identity-backed roles; staffing/owner/title workflow improvements; reliable integrations and approved provisioning adapters; secrets, audit and data protection; observability, backups and tested recovery; and formal security/business acceptance before controlled production rollout.
