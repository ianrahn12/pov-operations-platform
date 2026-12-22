# POV Operations Platform: review README

A pre-read for the Part 3 review, about ten minutes. It follows the presentation in order and adds the detail and links the slides leave out.

## In two minutes

- **What it is:** one home for every POV. SEs run the plan and record their effort, managers see ownership and workload, and executives get reports where every number opens the records behind it. It runs on Railway with approved demo data.
- **How I built it:** I wrote the brief and made the calls; Droid did most of the work at each stage. Most of the code landed in three pull requests, ending with [PR #6](https://github.com/ianrahn12/pov-operations-platform/pull/6), where the Workstream's parallel lanes came together as one app.
- **How I checked it:** required checks must pass before any merge. A separate reviewer agent found 11 issues in the sync upgrade before it merged, including one that would have left reports on stale data. After each merge, two read-only Droid agents assess the change.
- **What's next:** three groups of Phase 2 work (access and data protection, reliability and recovery, monitoring and releases), each with a gate to pass before live rollout.

GitHub links need read access to the private repository.

## Why I built it

Following the integration of Moveworks into ServiceNow, our POV operations became fragmented across several systems:

- **Labs platform:** Shared, multi-tenant environments used for sandbox POVs.
- **POV provisioning platform:** Dedicated, customer-specific ServiceNow and Moveworks instances.
- **Dynamics 365:** Accounts, opportunities, commercial data and SE activity notes.
- **SharePoint:** Customer-specific folders containing POV plans, success criteria and supporting documentation.

Today, we manually consolidate data from these systems into a spreadsheet, rely on SEs to keep missing information up to date, and use a Claude Artifact to prepare management reporting.

This process has several implications:

- **Incomplete and inaccurate data:** Manual updates are frequently missed, reducing confidence in reporting.
- **Limited operational visibility:** Managers lack a reliable view of POV execution, resource allocation and infrastructure utilization.
- **Missed optimization opportunities:** It is difficult to identify execution bottlenecks, compare POV effectiveness and improve processes at scale.
- **Unquantified business impact:** We struggle to accurately articulate the revenue influenced by POVs relative to the resources invested.
- **Manual reporting overhead:** Preparing management reviews requires repeated data consolidation and validation.

The POV Operations Platform was built to address these challenges by unifying fragmented data, automating reporting and introducing structured workflows for information that is not captured in existing systems.

## Try it

- **App:** <https://pov-operations-platform-production.up.railway.app>. Sign in with the access code I share separately. Reporting opens in the Executive view.
- **Deployed version:** the [health check](https://pov-operations-platform-production.up.railway.app/healthz) shows which commit is live. When I wrote this it showed `f544c8b`, the latest commit on main. Later merges show later commits.
- **One thing to check:** click the **Active POVs at risk** card. It shows a percentage with a count under it, such as "2 of 9": 2 of the 9 active POVs are at risk. The list it opens shows the same 9 POVs, with 2 marked **At risk**, because the card and the list come from the same records. Then open an at-risk POV to see its owner and team, success criteria, dated effort and activity.
- **What "at risk" means:** a POV is at risk if it's past its target date, has no success criteria or no accountable SE, or someone flagged it as at risk. Smaller issues, such as a target date within five weekdays or a week without activity, mark it **Needs attention** instead.
- **With more time:** use **View as** to switch to an SE (their own workspace), a Manager (team workload and staffing) or an Administrator (each data source's status and freshness under **Integrations**).

## How the app runs and how a change ships

The browser only shows data. The server decides who sees what and how every number is counted.

A React client talks to a Node and Express server that owns permissions, business rules and report definitions. SQLite stores the work records and accepted source snapshots. Railway hosts both as one service with persistent storage.

The server enforces the rules that matter most:

- **Sign-in:** an access code, and requests must come from the real site.
- **Who sees what:** checked on every request, by role.
- **Business rules:** a technical win isn't a closed deal, and each deal counts once.
- **Data sync:** running a sync again adds no duplicates.
- **Saved data:** SQLite sits on a persistent Railway volume, and restarts never overwrite it.

Where the data comes from:

- **Real, read-only:** Hybrid mode reads the live Purple CRM API (accounts, opportunities and commercial facts) and Purple Pages API (POV plans and success criteria), using approved synthetic datasets. An administrator starts each pull. If a refresh fails, the app keeps the last accepted data and shows a stale or error status. Edits stay in the app and are never written back to PurpleSuite.
- **Simulated:** Eval Instances and Labs are simulated feeds, not real ServiceNow or Moveworks provisioning. The people are fictional. The access code and **View as** are a demo sign-in, not single sign-on.
- **Tests:** fixed test data and no live calls.

A change ships in four steps:

1. **Build:** Droid agents work in parallel Workstream lanes.
2. **Review:** a pull request, with tests and Droid's review.
3. **Merge:** only when the required checks pass. The rule applies to admins too.
4. **Ship:** Railway deploys each merge to the live app, and Droid assesses each release.

The required check, "Node 22 checks", is the [CI workflow](https://github.com/ianrahn12/pov-operations-platform/blob/main/.github/workflows/ci.yml): type check, tests, build, lint and formatting. It must pass on code that's up to date with main. The [agent rules](https://github.com/ianrahn12/pov-operations-platform/blob/main/AGENTS.md) keep permissions on the server and PurpleSuite read-only.

## How I used Droid across the SDLC

Droid did most of the work at each stage. I set direction and made the calls.

| Stage | What Droid did | What I decided | Evidence |
| --- | --- | --- | --- |
| Requirements (my brief) | Studied my brief and the repo first | Wrote the problem, users and rules | [Business requirements](https://github.com/ianrahn12/pov-operations-platform/blob/main/POV_Operations_Business_Requirements%20%281%29.md) |
| Plan (Spec Mode) | Wrote the design, phased plan and agent rules | Settled open questions; approved the plan | [Technical plan](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/technical-plan.md), [AGENTS.md](https://github.com/ianrahn12/pov-operations-platform/blob/main/AGENTS.md) |
| Build (Workstream) | Parallel agents built it in tested steps | Made product calls; set approval gates | [PR #4](https://github.com/ianrahn12/pov-operations-platform/pull/4), [PR #5](https://github.com/ianrahn12/pov-operations-platform/pull/5), [PR #6](https://github.com/ianrahn12/pov-operations-platform/pull/6) |
| Test (CI + live app) | Tested each change, the live app and plans | Authorized the live tests; approved each fix | [PR #7](https://github.com/ianrahn12/pov-operations-platform/pull/7), [commit 6ebb911](https://github.com/ianrahn12/pov-operations-platform/commit/6ebb91124305405a33ce566bca5ae79226e2dbaf) |
| Review (Droid review) | A separate agent found 11 issues before merge | Merged only after fixes were rechecked | [Findings and fixes](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/evidence/local-review-and-workstreams.md) |
| Deploy (GitHub + Railway) | Opened PRs; Railway deploys each merge | Approved every merge and hosted change | [Merged pull requests](https://github.com/ianrahn12/pov-operations-platform/pulls?q=is%3Apr+is%3Amerged+sort%3Acreated-asc) |
| Assess (droid exec) | Two read-only agents check each merge | Asked for short reports, detail only if risky | [How they run](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/evidence/hosted-and-headless.md) |

**What Droid's testing found.** The automated tests were passing, but two problems only showed up on the live app and its data:

- **Hosted sign-in failed.** A Droid agent found it by trying to sign in to the live app in a browser. [PR #7](https://github.com/ianrahn12/pov-operations-platform/pull/7) fixed it with a regression test, and [PR #8](https://github.com/ianrahn12/pov-operations-platform/pull/8) fixed a similar sign-out failure.
- **Live POV plans used numbered headings.** Droid's sources agent found them while syncing the demo data. Commit [6ebb911](https://github.com/ianrahn12/pov-operations-platform/commit/6ebb91124305405a33ce566bca5ae79226e2dbaf) in PR #6 fixed it: the app now accepts numbered sections and still checks for missing and duplicate headings.

Droid traced each cause, wrote the fix and added tests that CI runs on every change. I approved each fix; it went through a pull request, and Railway deployed it to the live app.

## How it was built, PR by PR

Every change went through a pull request. Most of the code came from the first three build PRs: [PR #4](https://github.com/ianrahn12/pov-operations-platform/pull/4), [PR #5](https://github.com/ianrahn12/pov-operations-platform/pull/5) and [PR #6](https://github.com/ianrahn12/pov-operations-platform/pull/6) added about 18,900 of the roughly 27,300 lines added so far (about 70%), and PR #6 alone added almost half.

| Step | PRs | What changed |
| --- | --- | --- |
| Repo setup | [#1](https://github.com/ianrahn12/pov-operations-platform/pull/1), [#2](https://github.com/ianrahn12/pov-operations-platform/pull/2), [#3](https://github.com/ianrahn12/pov-operations-platform/pull/3) | Agent Readiness checks, the first readiness evidence, and data-source notes for agents |
| Foundation | [#4](https://github.com/ianrahn12/pov-operations-platform/pull/4) | Data contracts, SQLite storage, and the role and scope rules |
| First working version | [#5](https://github.com/ianrahn12/pov-operations-platform/pull/5) | Offline demo data, the POV registry and POV page, staffing, the first Eval sync and closure |
| Integrated MVP | [#6](https://github.com/ianrahn12/pov-operations-platform/pull/6) | The Workstream's lanes merged into one app: reporting, workspaces, read-only PurpleSuite sources, hosted sign-in and Business Logic Assurance |
| Live-testing fixes | [#7](https://github.com/ianrahn12/pov-operations-platform/pull/7), [#8](https://github.com/ianrahn12/pov-operations-platform/pull/8) | Hosted sign-in and sign-out |
| Roles and staffing | [#9](https://github.com/ianrahn12/pov-operations-platform/pull/9), [#10](https://github.com/ianrahn12/pov-operations-platform/pull/10) | Plain-language role views and approved Hybrid staffing mappings |
| Droid in CI | [#11](https://github.com/ianrahn12/pov-operations-platform/pull/11), [#19](https://github.com/ianrahn12/pov-operations-platform/pull/19), [#20](https://github.com/ianrahn12/pov-operations-platform/pull/20) | Release Impact added; each report checked, then posted on the merged PR; results recorded |
| Sync upgrade | [#12](https://github.com/ianrahn12/pov-operations-platform/pull/12) | One flow for workspaces, plans and Eval sync; the 11 review fixes shipped here |
| Polish | [#13](https://github.com/ianrahn12/pov-operations-platform/pull/13), [#14](https://github.com/ianrahn12/pov-operations-platform/pull/14), [#16](https://github.com/ianrahn12/pov-operations-platform/pull/16), [#17](https://github.com/ianrahn12/pov-operations-platform/pull/17) | Branding and a new sign-in page, the Executive default view, simpler labels and wording, CRM forecast close dates |
| Guardrails | [#15](https://github.com/ianrahn12/pov-operations-platform/pull/15) | Basic repository guardrails, taking Agent Readiness to 34 |
| Reviewer README | [#18](https://github.com/ianrahn12/pov-operations-platform/pull/18) | The first version of this document |
| Latest fix | [#22](https://github.com/ianrahn12/pov-operations-platform/pull/22) | Links from other sites, such as this document, now open the sign-in page; cross-site API calls and form posts are still rejected |

[All merged pull requests, oldest first](https://github.com/ianrahn12/pov-operations-platform/pulls?q=is%3Apr+is%3Amerged+sort%3Acreated-asc)

## How I checked the work

Four checkpoints. Only the required checks can block a merge; the others inform my calls.

| Checkpoint | What it does | Evidence |
| --- | --- | --- |
| Repo guardrails (required) | Required checks must pass before any merge, and the rule applies to admins too. Agent Readiness rose from 22 to 27 to 31 to 34 passing criteria. | [CI workflow](https://github.com/ianrahn12/pov-operations-platform/blob/main/.github/workflows/ci.yml), [22 → 27](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/factory-readiness-summary.md), [31 → 34](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/evidence/readiness-comparison.md) |
| Separate Workstream review (during build) | A reviewer agent that didn't write the code found 11 issues in the sync upgrade before its pull request: 2 high, 2 medium and 7 low. Code fixes came with regression tests, and the reviewer rechecked them. | [Findings and fixes](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/evidence/local-review-and-workstreams.md), [PR #12](https://github.com/ianrahn12/pov-operations-platform/pull/12) |
| Automatic security review (advisory) | Droid security-reviews each pull request. No findings so far, and it can't block a merge. | [PR #12 review](https://github.com/ianrahn12/pov-operations-platform/pull/12#issuecomment-7893867828) |
| Post-merge assessments (advisory) | After each merge, two read-only agents run in CI. One rates release risk; one checks business rules against the code and tests. | [Release Impact](https://github.com/ianrahn12/pov-operations-platform/blob/main/.github/workflows/release-impact.yml), [Business Logic Assurance](https://github.com/ianrahn12/pov-operations-platform/blob/main/.github/workflows/business-logic-assurance.yml) |

The first two Agent Readiness reports scored 72 criteria and the last two 74, so the early steps are close but not exact.

**Where the 11 issues came from.** The separate Workstream reviewer found them while the sync upgrade was being built, before PR #12 was opened. Droid's automatic review on GitHub is a different check. It found no issues on any pull request from #2 to #22, including PR #12, which already contained the fixes.

**One example: the Eval sync.**

- **Found:** after its first run, the Eval sync dropped new requests and updates.
- **Why it mattered:** POVs, SEs, managers and reports would have relied on stale data, while the app looked fine.
- **Fixed:** before merge, with regression tests, and rechecked by the reviewer.

## Factory in practice

A Workstream built it in parallel lanes, with my approvals. After each merge, Droid checks it in CI.

**Workstream lanes.** The foundation came first. Then two Droids built Registry and Reporting in parallel on that shared foundation, while other Droids handled the data sources, testing and an independent review. An orchestrator coordinated scope, integration and approval gates, and the lanes shipped together in [PR #6](https://github.com/ianrahn12/pov-operations-platform/pull/6/commits). I approved the plan, hosted changes and every merge.

**My product calls:** one accountable SE per POV; count POVs, not environments; count commercial value once per opportunity; let CRM, Pages and the app each own their own data; one sync button that's safe to rerun; and permissions enforced on the server.

**Droid in CI.** After each merge to main, two read-only `droid exec` agents assess the change, with no person in the run. Each report is checked, then posted on the merged pull request. Both are advisory.

- **Release Impact** rates the risk of each merge as routine or material. It rated [PR #19](https://github.com/ianrahn12/pov-operations-platform/pull/19#issuecomment-7921760213) material (workflow, script and app changes) and [PR #20](https://github.com/ianrahn12/pov-operations-platform/pull/20#issuecomment-7922526941) routine (docs only).
- **Business Logic Assurance** checks that code and tests back five business-rule areas: sync, who sees what, reporting, credit and alerts. Every answer must cite real lines of code or tests, or say "insufficient evidence". All five areas were supported on [PR #19](https://github.com/ianrahn12/pov-operations-platform/pull/19#issuecomment-7921762128) and [PR #20](https://github.com/ianrahn12/pov-operations-platform/pull/20#issuecomment-7922526194).
- **The latest merge,** [PR #22](https://github.com/ianrahn12/pov-operations-platform/pull/22#issuecomment-7933100406), was rated material; the report named the sign-in guard and its tests. All five areas were [supported](https://github.com/ianrahn12/pov-operations-platform/pull/22#issuecomment-7933100992) again.

## What I'd do with more time: Phase 2 (proposed)

These are proposals from the [technical plan](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/technical-plan.md#phase-2-production-hardening-post-mvp), not built and not commitments. Each group has a gate to pass before live rollout.

1. **Trusted access and data protection:** single sign-on and real roles, a managed secret store, and data classification and retention. Gate: sign-on, expiry and cross-team denials tested; a staging credential rotated and revoked.
2. **Reliability, backups and tested recovery:** connectors added one source at a time with retries, backups with point-in-time recovery, and managed Postgres before running more than one server. Gate: a restore drill meets recovery targets, and failed syncs replay cleanly in staging.
3. **Monitoring and controlled releases:** alerts for stale syncs with owners and runbooks, separate staging and production, and gated promotions and connectors. Gate: a simulated stale sync raises an alert, and a release and rollback are rehearsed.

Only after those gates pass would I pilot with controlled live data, turning on one connector at a time with business and security sign-off.

## Limits

- New CRM opportunities need an administrator staffing-mapping script before an SE can register them. Some owners can't be selected, and closed records limit title edits.
- There are no measured results yet. SE leadership should agree success targets before a pilot.
- Agent Readiness measures development practices, not security, correctness or production readiness. The `droid exec` results are advisory, not certification.

## Key links

- **What I built:** [business requirements](https://github.com/ianrahn12/pov-operations-platform/blob/main/POV_Operations_Business_Requirements%20%281%29.md), [PR #4](https://github.com/ianrahn12/pov-operations-platform/pull/4), [PR #5](https://github.com/ianrahn12/pov-operations-platform/pull/5), [PR #6](https://github.com/ianrahn12/pov-operations-platform/pull/6), [all merged pull requests](https://github.com/ianrahn12/pov-operations-platform/pulls?q=is%3Apr+is%3Amerged+sort%3Acreated-asc)
- **Plan:** [technical plan](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/technical-plan.md), [plan workspace contract](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/plan-workspace-contract.md), [AGENTS.md](https://github.com/ianrahn12/pov-operations-platform/blob/main/AGENTS.md)
- **What's live:** [the app](https://pov-operations-platform-production.up.railway.app), [health check](https://pov-operations-platform-production.up.railway.app/healthz), [code at f544c8b](https://github.com/ianrahn12/pov-operations-platform/tree/f544c8b1871e05ef15f2150327c01bd4c3db8bfa), [main CI on f544c8b](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50945056257), [hosted evidence](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/evidence/hosted-and-headless.md)
- **Review:** [findings and fixes](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/evidence/local-review-and-workstreams.md), [PR #12](https://github.com/ianrahn12/pov-operations-platform/pull/12), [PR #12 review](https://github.com/ianrahn12/pov-operations-platform/pull/12#issuecomment-7893867828)
- **Agent Readiness:** [22 → 27](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/factory-readiness-summary.md), [31 → 34](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/evidence/readiness-comparison.md), [guardrails PR #15](https://github.com/ianrahn12/pov-operations-platform/pull/15)
- **Droid in CI:** [Release Impact on f544c8b](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50945174972), [Business Logic Assurance on f544c8b](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50945056231), workflows: [release impact](https://github.com/ianrahn12/pov-operations-platform/blob/main/.github/workflows/release-impact.yml), [business logic](https://github.com/ianrahn12/pov-operations-platform/blob/main/.github/workflows/business-logic-assurance.yml), [the five areas](https://github.com/ianrahn12/pov-operations-platform/blob/main/docs/qa/reconciliation-assurance.md)
