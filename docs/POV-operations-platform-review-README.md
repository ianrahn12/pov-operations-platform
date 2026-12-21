# POV Operations Platform: review README

A five-minute pre-read for the Part 3 review.

**What I'd most like your read on:** whether this makes clear which decisions I owned, how I used Droid, and how I verified what shipped. Trying the app and opening the links are optional.

## Why I built it

POV work is spread across CRM opportunities, evaluation plans, provisioning records and day-to-day tracking. That makes it hard for SE leaders to see who owns each POV, how much effort it takes, whether it is meeting its success criteria, and where the risks are.

The POV Operations Platform gives every POV one home. SEs run the plan and record their effort, managers see staffing and team workload, and executives get reports where every number opens the records behind it. Technical success and commercial outcome stay separate: a successful evaluation is not automatically a won deal.

These are intended benefits, not measured results. The app runs on synthetic demo data and hasn't been piloted.

## Try it (optional, about two minutes)

- **App:** <https://pov-operations-platform-production.up.railway.app>. Sign in with the access code I share separately. Reporting opens in the Executive view.
- **Deployed version:** the [health check](https://pov-operations-platform-production.up.railway.app/healthz) shows which commit is live. On 21 Dec 2026 it showed `0319c79`, then the latest commit on main. Later merges show later commits.
- **One thing to check:** click the **Active POVs at risk** card. It shows "N of M". The list it opens has the same M active POVs, with N marked **At risk**, because the card and the list come from the same query. Then open an at-risk POV to see its owner and team, success criteria, dated effort and activity.
- **Please don't** run a sync or link or apply a plan. The demo data is shared, and both change it.
- **With more time:** use **View as** to switch to an SE (their own workspace), a Manager (team workload and staffing) or an Administrator (each data source's status and freshness under **Integrations**).

GitHub links need read access to the private repository. No Factory account or Workstream access is needed.

## Evidence

| Area | Claim | Links |
| --- | --- | --- |
| What I built | A POV workspace for SEs, managers and executives that ties the work to the reporting. | [Business requirements](https://github.com/ianrahn12/pov-operations-platform/blob/main/POV_Operations_Business_Requirements%20%281%29.md), [application PR #12](https://github.com/ianrahn12/pov-operations-platform/pull/12) |
| Plan | The business problem became a modular design, rules for which source owns which data, and a phased delivery plan. | [Technical plan](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/technical-plan.md), [plan workspace contract](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/plan-workspace-contract.md) |
| Build and ship | The code and tests are on main, main CI passed, and the hosted app shows which commit is live. | [Code at 0319c79](https://github.com/ianrahn12/pov-operations-platform/tree/0319c7950fae0ab20b93c8d586dc0711269beb34), [main CI, 21 Dec 2026](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50870063871), [live health](https://pov-operations-platform-production.up.railway.app/healthz), [hosted evidence](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/evidence/hosted-and-headless.md) |
| Agent Readiness | Formal reports rose from 22 to 34 passing criteria, ending at Level 3 (Standardized). This measures how ready the repo is for agents, not app quality. | [22 → 27](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/factory-readiness-summary.md), [31 → 34](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/evidence/readiness-comparison.md), [guardrails PR #15](https://github.com/ianrahn12/pov-operations-platform/pull/15) |
| Code review | A separate Droid reviewer found 11 issues in the sync upgrade before it merged. All were fixed before merge and rechecked, and Droid's PR review then found no issues. | [Findings and fixes](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/evidence/local-review-and-workstreams.md), [PR #12 review](https://github.com/ianrahn12/pov-operations-platform/pull/12#issuecomment-7893867828) |
| Workstreams | Workstream lanes for foundation, sources, workspace, reporting, QA, review and branding delivered one integrated goal. | [Lanes and completed work](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/evidence/local-review-and-workstreams.md), [integration PR #12](https://github.com/ianrahn12/pov-operations-platform/pull/12), [branding PR #13](https://github.com/ianrahn12/pov-operations-platform/pull/13) |
| Droid in CI | After each merge to main, two read-only `droid exec` agents assess the change with no person in the run. One rates release impact; the other checks five business rules against the code and tests. Both are advisory. | [Release Impact: routine](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50870310836), [Business Logic Assurance: 5 of 5 supported](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50870063883), workflows: [release impact](https://github.com/ianrahn12/pov-operations-platform/blob/main/.github/workflows/release-impact.yml), [business logic](https://github.com/ianrahn12/pov-operations-platform/blob/main/.github/workflows/business-logic-assurance.yml) |

## How I built it with Factory

I wrote the brief and made the calls; Droid did most of the work at each stage.

- **Plan:** Spec Mode turned my brief into the design, a phased plan and the agent rules. I settled the open questions and approved the plan.
- **Build:** a Factory Workstream built the foundation first, then the registry and reporting work in parallel lanes. I approved hosted changes and every merge.
- **Test:** CI runs on every PR. Droid also tested the hosted app in a real browser and found a sign-in failure and numbered plan headings that the automated tests had missed. Both were fixed with new tests ([PR #7](https://github.com/ianrahn12/pov-operations-platform/pull/7), [PR #6](https://github.com/ianrahn12/pov-operations-platform/pull/6)).
- **Review:** a reviewer agent that didn't write the code found the most serious defect: after its first run, the Eval sync dropped new requests and updates, so reports would have run on stale data. It was fixed before merge.
- **Deploy and assess:** merges to main deploy to Railway, and the two `droid exec` agents assess each one.

**My product calls:** one accountable SE per POV; count POVs, not environments; count commercial value once per opportunity; let CRM, Pages and the app each own their own data; one sync button that's safe to rerun; and permissions enforced on the server.

## Architecture and data boundaries

A React client talks to a Node and Express server that owns permissions, business rules and report definitions. SQLite stores the work records and accepted source snapshots. Railway hosts both as one service with persistent storage.

- **Real, read-only:** Hybrid mode reads the live Purple CRM API (accounts, opportunities and commercial facts) and Purple Pages API (POV plans and success criteria), using approved synthetic datasets. An administrator starts each pull. If a refresh fails, the app keeps the last accepted data and shows a stale or error status. Edits stay in the app and are never written back to PurpleSuite.
- **Simulated:** Eval Instances and Labs are simulated feeds, not real ServiceNow or Moveworks provisioning. The people are fictional. The access code and **View as** are a demo sign-in, not single sign-on.

## Limits

- New CRM opportunities need an administrator staffing-mapping script before an SE can register them. Some owners can't be selected, and closed records limit title edits.
- There are no measured results yet. SE leadership should agree success targets before a pilot.
- Agent Readiness measures development practices, not security, correctness or production readiness. The `droid exec` results are advisory, not certification.

## What I'd do next: Phase 2 (proposed)

These are proposals from the [technical plan](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/technical-plan.md#phase-2-production-hardening-post-mvp), not built and not commitments. Each group has a gate to pass before live rollout.

1. **Trusted access and data protection:** single sign-on and real roles, a managed secret store, and data classification and retention. Gate: sign-on, expiry and cross-team denials tested; a staging credential rotated and revoked.
2. **Reliability, backups and tested recovery:** connectors added one source at a time with retries, backups with point-in-time recovery, and managed Postgres before running more than one server. Gate: a restore drill meets recovery targets, and failed syncs replay cleanly in staging.
3. **Monitoring and controlled releases:** alerts for stale syncs with owners and runbooks, separate staging and production, and gated promotions and connectors. Gate: a simulated stale sync raises an alert, and a release and rollback are rehearsed.

## What I learned

I'd start with one SE workflow and make it work end to end (register a POV, apply its plan, track the work, record the outcome) before expanding into reporting and automation, because reporting is only as good as the records behind it. I'd also build in two checks from the start: live testing found what the automated tests missed, and a separate review caught the most serious defects.
