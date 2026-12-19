# POV Operations Platform — Business Requirements
**MVP delivery | Factory RVP panel walkthrough | Synthetic data**

## 1. Assignment to Droid
Act as the engineering partner for this product. This document specifies the business problem, workflows, requirements and acceptance criteria; it is intentionally not an implementation specification. Inspect the repository, assess its agent readiness, propose a technical design and phased build plan, and identify any material ambiguities before implementation. Create and maintain the technical planning documents and repository instructions in Factory. Prioritize a working, deployed MVP that supports the end-to-end workflow and provides a maintainable foundation for Phase 2.

The product should showcase the complete Factory software development lifecycle: idea and planning, agent readiness, workstreams, implementation, tests, Droid code review, remediation, a merged pull request, headless Droid automation, and deployment. Do not claim any of these activities occurred unless they actually occurred.

## 2. Business problem and product vision
An enterprise Solutions Engineering organization runs customer proofs of value (POVs) across several systems. The data is fragmented among environment provisioning applications, CRM opportunity notes and POV plans. Manual spreadsheet reporting creates inconsistent definitions, missing ownership and incomplete engagements, duplicate records, limited risk visibility and unreliable measures of SE performance.

Build a centralized POV operations platform that reconciles source records, creates a reliable engagement registry, enables SEs to manage execution, helps managers allocate capacity and intervene, and gives SE executives actionable performance and commercial-conversion reporting. The application should support this operating model, not merely visualize precomputed figures.

Primary value: measure and manage customer engagements rather than count provisioned environments.

## 3. Terminology and business entities
- **POV:** a distinct customer evaluation engagement, with its own start, target completion, lifecycle, health and closure outcome. An opportunity can have multiple POVs. A POV may have zero or more associated Eval Instances or Labs access records.
- **Traditional POV:** dedicated evaluation engagement using **Eval Instances**. A traditional provisioning request groups the dedicated ServiceNow and Moveworks instances for the same POV. Track each platform and instance separately, including pending provisioning and replacements, and retain the existing platform applicability rules.
- **Lab-based POV:** evaluation through **Labs**. Track the individual customer's evaluation access record, not the shared sandbox as the engagement identity. Labs do not require dedicated Eval Instances or their integration configuration.
- **Account / Opportunity:** commercial entities from CRM. Multiple POVs under an opportunity must never multiply the commercial value of that opportunity in reporting.
- **Products:** every POV includes **Moveworks** because the MVP tracks the Moveworks team's workload. Additional selections come from the administrator-managed ServiceNow product catalog. Product reporting counts the engagement once within each selected product and deduplicates it across products in combined totals.
- Use the labels **SE**, **Eval Instances** and **Labs** consistently throughout the UI; do not use GenLabs or GenAI Eval Instance.

## 4. Organization and visibility
Hierarchy:
- Geographies: AMS, EMEA, APAC.
- US major areas: Enterprise Verticals, Healthcare & Life Sciences (HCLS), Financial Services, TMT, Commercial, Public Sector.
- Country filtering for EMEA and APAC; retain a suitable country field for all opportunities. US major-area breakdown is specific to the US.
- SEs report to SE managers and belong to an organizational scope. An account/opportunity has an AE. The prime Moveworks SE is the POV's single accountable owner. Record the named ServiceNow SE separately when present, and allow additional named collaborating SEs. Contributors are not co-owners. Keep explicitly unassigned open work visible to the responsible team with the applicable ownership alert until staffed.
- Use verified Moveworks staffing information as a default when present, without overwriting a local assignment. If Purple CRM does not supply required SE assignments or organizational hierarchy, use explicitly labeled synthetic staffing and organization mappings keyed to known records. Keep this provenance separate from CRM facts. Never create or infer authoritative account/opportunity identities, value, stage, commercial outcome, or close date from a synthetic mapping. Missing CRM facts remain unknown.

| Role | Visibility and permitted actions |
|---|---|
| SE | Own assigned POVs, own workspace and notifications; update authorized owned records, register planned engagements, resolve own reconciliation issues, manage execution and close owned POVs. A named ServiceNow SE or collaborator may view relevant evaluation scope, success criteria, progress and collaboration details on the assigned POV and log or correct only their own effort. Participation alone grants no execution edits, reassignment, closure, source resolution or team-wide access. |
| SE Manager | Team-scoped registry, overview, team workspace, notifications and relevant personal workspace; assign and reassign the prime SE and manage contributor membership within authorized scope, review risks and effort, coach execution, drill into team records and resolve team issues. May record cancellation before assignment for the responsible team, without general closure authority. |
| SE Executive | Organization-wide overview, registry, team-level performance views and notifications; drill into geography, major area, managers, SEs and engagements. |
| Administrator | All registry records, integrations, administrative settings and notifications; manage catalog, organization configuration, sources and risk rules. |

Only administrators may see or enter the **Integrations** and **Settings** sections. Authorized SEs/managers may resolve discrepancies within their own/team POV detail page without entering integrations administration. Executive oversight does not imply integration administration privileges.

Apply the same ownership and participation policy to direct links and API actions. Removing active participation removes the access it granted; earlier assignment, effort or closure credit does not grant current edit access. Historical performance views permit scoped, read-only closure drill-downs, not unrestricted access to the current record.

Use a prominent role switcher for the four fictional MVP personas; dynamically filter data, permitted actions and navigation according to the selected role. Production SSO and enterprise authentication are beyond this MVP. The MVP uses exclusively fictional data, including in the approved PurpleSuite source datasets. Never use production credentials, real customer plans or proprietary records. The only external source credentials permitted are authorized, read-only credentials for those synthetic datasets, injected server-side.

## 5. Source systems and reconciliation
Use four independently sourced synthetic datasets. Purple CRM and Purple Pages are read through their live APIs; Eval Instances and Labs are generated by the application as separate synthetic source systems. Live and synthetic adapters use the same normalized data contracts and reconciliation logic, not a pre-joined dashboard dataset. The application never writes to PurpleSuite.

| Source system | Mode | Business information owned |
|---|---|---|
| Purple CRM | Read-only live API to synthetic data | Authoritative account and opportunity identities and names, AE, sales stage, opportunity value, opportunity notes, commercial outcome, recorded closed-won value and close date. Verify available fields in the integration handoff; do not substitute another source for missing authoritative facts. |
| Eval Instances | Application-generated synthetic provisioning feed | Traditional provisioning request identity, its dedicated ServiceNow and Moveworks instances, and each instance's identity, platform, provisioning dates and status. |
| Purple Pages | Read-only live API to synthetic data | POV plan reference, documented scope and source success criteria. Does not own CRM identities or the working POV record. |
| Labs | Application-generated synthetic feed | Individual customer evaluation access ID, linked CRM account/opportunity, access status and dates. A shared sandbox reference, if present, is metadata only. |
| Application-owned registry (not an external source) | Local application state | Canonical POV identity, staffing and history, effort, product selection, engagement type, execution lifecycle, target dates, health/escalation, closure and attribution, Technical Win evidence, reconciliation resolution and management actions. |

Source values that are authoritative should not be silently overwritten by another source. Authorized changes to application-owned fields persist; source conflicts surface for review. Provide source-record drill-downs with safe references to fictional records, not private employer URLs.

### Cross-source consistency

- Generate Eval Instances and Labs against existing synchronized Purple CRM account/opportunity pairs, using their stable IDs. Do not create invented CRM identities in hybrid mode. If CRM has never synchronized successfully, defer dependent generation until valid references exist; after an outage, identify any retained data as last-known rather than fresh.
- Purple Pages POV plans must carry the exact account and opportunity names in Purple CRM. Use stable references where available and verify that the opportunity belongs to the referenced account and both names agree. If stable relationship references are absent, an exact name pair can identify a CRM opportunity only when it is unique; it is never enough on its own to link or merge POVs. Keep provider record IDs separate from relationship references.
- An unresolvable relationship, non-unique name pair without a valid stable reference, conflicting ID/name or otherwise ambiguous match generates an actionable issue for authorized review. Do not fall back to names when a supplied stable reference conflicts, automatically apply a conflicting plan, or overwrite previously accepted links or facts. Authorized users resolve or record the discrepancy locally; the application does not correct external records.

### Reconciliation rules
1. Use stable source-system + record IDs; repeated synchronization of an unchanged source record is idempotent.
2. An Eval Instance or Labs access record can link to at most one canonical POV at a time. Resolve a traditional provisioning request to one POV; all its accepted instances, even when received separately or replaced, must belong to that POV. A conflicting member link is a review issue, not a second POV or an automatic move. For Labs use the individual access ID, never the shared sandbox ID, as the link or counting unit.
3. Prioritize an existing explicit mapping or canonical engagement reference. For unlinked records, consider opportunity ID, engagement type, ownership and lifecycle. Do not merge simply because account/opp names match.
4. Automatically link only when there is an unambiguous eligible match. If multiple candidates exist, create a reconciliation issue and let an authorized user choose the proper match. Do not silently merge two POVs.
5. Where an environment represents a new engagement, register a new discovered POV or queue it for review if insufficient information exists. If no opportunity can be identified, surface an unmatched issue; do not invent customer identifiers or double-count it as a confirmed engagement.
6. On manual registration, show existing POVs for the selected opportunity, including planned/open candidates; allow a distinct engagement when legitimately needed and associate the source record when it later arrives.
7. Required source records depend on the POV type and lifecycle. Do not flag planned POVs for an environment that is not yet provisioned or Labs for missing traditional Eval Instances. Active traditional engagements need the applicable ServiceNow and Moveworks instance records; an active Labs engagement needs its own access record.
8. Missing required plan/success criteria, unmatched environments, ambiguous matches and conflicting values create actionable issues.
9. Permit authorized users to link/unlink records, resolve mapped discrepancies, correct application-owned fields, assign SE ownership and dismiss irrelevant issues with a recorded reason. Track changes in an activity history.
10. Sync must show per-source mode, status, most recent attempt, last successful synchronization, counts of processed/matched/new/unmatched/conflicting records, and identifiable issues or sanitized errors. Distinguish a failed or blocked attempt from success with no new records. Provide a repeatable scenario for newly discovered source records and an unchanged re-sync.

Example: an SE registers a planned traditional POV and a provisioning request later arrives with the ServiceNow instance. Its Moveworks instance arrives on the next sync. Both link to the existing POV. A replacement increases the count of distinct Eval Instances, not the engagement count. A separate Labs access record can support a distinct POV on the same opportunity; the opportunity value still counts once.

Reconciliation states: matched/complete, incomplete, unmatched, conflict. A POV may have multiple specific issues; aggregate status must be explainable from details.

### Integration operation and fallback

- Only administrators can see or run integrations. Label each live API and synthetic source clearly, and never expose credentials or raw provider errors in the browser, activity history, logs or evidence.
- A failed or incomplete external sync must preserve previously synchronized records, links, last successful time and progress marker. Continue serving the last accepted data with a visible stale/error status where applicable. An outage or omission from a fetch does not imply deletion and must not trigger a silent switch to fixtures.
- Keep an explicitly labeled **Offline fixture mode** with fixed local fixtures for all four sources. It makes no PurpleSuite API calls and keeps fixture data separate from the live-synced state. Use server-side environment variables locally and Railway secrets when hosted; no PurpleSuite credentials in frontend code, the repository, test fixtures, standard CI or headless Business Logic Assurance.

## 6. Canonical POV record
Capture and display the following where relevant:
- Stable engagement ID and name; account and opportunity IDs/name.
- Geo, country, US major area, AE, current prime Moveworks SE, responsible team and manager, named ServiceNow SE and additional contributors. Show synthetic staffing or organizational provenance where applicable.
- Engagement type (Traditional or Lab-based); required Moveworks product and any additional selected ServiceNow products.
- Lifecycle status, health, reconciliation status, associated source records and counts of distinct Eval Instances or individual Labs access records, as applicable.
- Planned start, actual start, target completion and actual completion dates.
- Opportunity stage/value and commercial outcome/date from CRM.
- POV scope, success criteria (structured checklist or clear documented list), risks, next steps and meaningful last-update date.
- Closure outcome, completion date, supporting rationale, and the accountable SE and responsible team recorded at closure. A cancellation before assignment records the team and rationale with no accountable SE. For Technical Wins capture the win date and evidence.
- Traditional provisioning request and platform instance IDs, status and provisioning dates, or the Labs evaluation access ID, status and dates.
- Effort entries by contributing SE and work date.
- Activity history of material updates, owner/team and contributor changes, linking, escalations and closure.

Planned engagements are legitimate even before provisioning. Avoid equating an environment's existence or provision date with a confirmed execution start without evidence.

## 7. Lifecycle and execution
| POV status | Meaning |
|---|---|
| Planned | Engagement registered; execution not started. |
| Active | Customer evaluation underway. |
| On Hold | Evaluation temporarily paused. |
| Closed | Execution is complete or terminated. |

The four allowed closure outcomes are **Technical Win**, **Technical Loss**, **Inconclusive**, and **Cancelled**. Closing a POV requires an outcome, completion date and rationale. Planned/active/on-hold status must not fabricate a closure outcome; separate the POV lifecycle, environment provisioning, health, reconciliation and sales stage.

Track initial staffing and effective changes to the accountable SE, responsible team and contributors, including who made the change and when. Reassignment changes current workload immediately. Require a prime Moveworks SE and responsible team at closure and store both as they stand when closure is recorded, independent of the reporting completion date. The responsible team's authorized manager can cancel a POV before it has ever had a prime SE. Preserve the team, completion date and cancellation rationale with no SE assignment. This exception does not apply to a previously staffed POV whose assignment was later cleared. Later updates must not recalculate closure attribution.

For a **Technical Win**, capture the recorded success criteria results, customer champion acknowledgment and its status, supporting notes, outstanding objections and commercial next steps in the existing close flow. Retain the evidence with the closure even if the working checklist changes. Record acknowledgment as received, pending or not recorded; only mark received for actual acknowledgment. Document where evidence is unavailable. A positive acknowledgment is not required for closure. Do not add an approval workflow or infer a CRM outcome from this evidence.

SE flow: review owned or collaborating POVs, register planned work, validate source links, select products, confirm scope and success criteria, log effort, update execution details and close owned work with the required rationale and evidence.

Manager flow: review team volume, staffing, effort and capacity; identify unowned or at-risk engagements, reassign ownership and contributors where appropriate, and coach execution. Review loss/inconclusive outcomes and Technical Win evidence without retroactively changing performance credit.

Executive flow: review overall performance and trends, compare teams/regions/types/products, identify areas for intervention and drill into the underlying records. Report technical performance separately from commercial results.

### SE effort

Keep a single editable total for each SE, POV and calendar work date, with no timer, timesheet approval or billing workflow. The owner or a named contributor can record or correct their own time on an authorized POV. Show hours by engagement, contributing SE, team, product and evaluation type. Filter effort by work date. Group effort by the contributor's team at first entry, not the POV owner's team; label unmapped entries and do not reattribute time after reassignment or correction. Label product-specific totals as non-additive: a multi-product POV's hours may appear in each applicable product view, but combined totals count each entry once.

## 8. Health, notification and risk management
Health labels: **On track**, **Needs attention**, **At risk**, **Not assessed**. Health is independent of status. Derive health from applicable execution rules, distinguish execution risk from data hygiene, and let users manually escalate with a documented reason. Automated evaluation must not silently clear a valid manual escalation.

Initial risk/notification rules (administrator-configurable):
| Trigger | Severity | Recipients |
|---|---|---|
| Active POV past target completion | High | SE and manager |
| SE explicitly flags POV at risk | High | Manager |
| Active POV lacks documented success criteria | High | SE |
| Planned or active engagement lacks an accountable prime SE | High | Manager or responsible management queue |
| Active POV target completion is within next 5 business days | Medium | SE |
| Active POV has no meaningful update for 7 days | Medium | SE |
| Required source record is missing or unmatched | Medium | SE; route unassigned issues to manager/admin as appropriate |
| Technical-win opportunity remains open 30+ days | Medium | SE and manager |

Show actionable notifications with severity, reason, owner, target record, status and direct navigation. Acknowledge or resolve alerts and avoid duplicates from unchanged syncs; regenerate or update alerts when conditions materially change. Only relevant outstanding execution risks affect open-POV health; a post-win commercial follow-up should not make a closed evaluation at risk.

Use weekdays for the five-business-day rule unless a calendar is later supplied. When a rule directs an alert to an SE, use the accountable prime SE, not the contributors. Keep the manager or management queue routing for unassigned work. No real email or Slack delivery is needed; show notifications in-app.

## 9. Executive dashboard and reporting
Headline KPIs, trends over time, breakdowns and drill-downs must be computed from live application records. No hardcoded metric tiles.

| Metric | Definition |
|---|---|
| Planned POVs | POVs in Planned state. |
| Active POVs | POVs in Active state; On Hold reported separately, not silently counted as Active. |
| Open POVs | Planned + Active + On Hold. |
| Technical win rate | Technical Wins / (Technical Wins + Technical Losses) among POV closures in the selected period. Show denominator and separately display Inconclusive and Cancelled counts. If denominator is zero, show N/A. |
| POV throughput | Count of all POV closures in the selected period, broken down by outcome. A cancellation before assignment counts for the responsible team, not for any individual SE. |
| Average POV duration | Actual completion date minus actual start date for closed POVs with dates; report in calendar days and exclude records with missing dates or invalid durations. |
| At-risk POVs | Active POVs classified as At risk; report count and proportion of active POVs. |
| Active opportunity value | CRM opportunity value, summed once per unique opportunity among active POVs in scope. |
| SE workload | Active and planned POV counts by current accountable SE and responsible team, with On Hold and unassigned volume separately visible. Contributors never multiply the owner workload count. |
| SE effort | Sum recorded hours by engagement, contributing SE, recorded contributing team, product or evaluation type, within the selected work dates and scope. Do not sum overlapping product slices into a combined total. |
| Data completeness | Proportion of POVs satisfying all applicable required fields and source-record requirements for their lifecycle/type. |
| Technical win to closed-won conversion | Unique opportunities with a technical win and closed-won CRM outcome / unique opportunities with a technical win and a resolved (won or lost) CRM outcome. Pending opportunities excluded from denominator and reported separately. |
| Pending commercial conversion | Unique open CRM opportunities with at least one Technical Win. |
| Technical win opportunity value | Sum of CRM opportunity value once for each unique technically won opportunity in scope. |
| Closed-won opportunity value | Sum of actual/recorded closed-won value once for each unique commercially won opportunity with a technical win in scope. |
| Time from technical win to close | Calendar days from first recorded Technical Win for the opportunity to actual commercial close (report closed-won separately or explicitly label the cohort). Invalid or missing dates excluded. |

Specify date basis visibly: closure metrics use POV completion date and frozen accountable SE/team; commercial metrics use the opportunity's earliest valid recorded Technical Win date and its current sales outcome; effort uses work date; open inventory uses current assignments and remains a snapshot. Use the Technical Win closure attribution for SE/team eligibility without recomputing the opportunity's first win date from a later report window or subset of POVs. A repeat win never moves the same opportunity into another period. Preserve role and dimension eligibility, consistent denominators, and no double counting across filters.

Global filters: date range, geo, US major area, country, product, POV type, manager, SE. Role scope constrains the results. Cascading organization filters and meaningful empty states are expected.

Analysis views:
- Organization/team performance comparative view.
- POV type comparisons (Traditional vs Labs).
- SE capacity/workload, assignment and effort views.
- Product-level performance and complexity signals.
- Outcome distribution and time trends.
- Technical-to-commercial conversion funnel or equivalent outcome breakdown.
Click metrics/chart segments/rows to see their underlying engagement or opportunity cohort; preserve applicable filters and denominator semantics.

## 10. Application navigation and interaction
Provide a coherent enterprise SaaS layout with role-aware navigation:
- **Overview:** executive/manager/SE scoped KPIs, performance trends and insights.
- **POV Registry:** searchable, filterable table with status, health, ownership, products, type, timeline and reconciliation; create/edit and drill-down actions based on role.
- **My Workspace:** owned and collaborating POVs shown separately, planned work, own effort, priority notifications, upcoming milestones and required actions.
- **Team Workspace:** team workload, assignments, effort summaries, at-risk/overdue engagements, coaching opportunities and performance; manager and executive scoped.
- **Integrations (Admin only):** clearly labeled live and synthetic sources, synchronization controls, most recent attempt and success, status and counts, sanitized errors, and unmatched records and resolution. Show when the app is in Offline fixture mode.
- **Notifications:** prioritized actionable alerts.
- **Settings (Admin only):** product catalog, organization hierarchy and risk/notification configuration; synthetic workspace reset.

POV detail workspace:
- Overview: customer, opportunity, commercial stage/value, accountable owner and contributors, products, status, health and dates.
- Execution: scope, success criteria, next steps, risks, lightweight effort entry and Technical Win evidence when closed.
- Environments: traditional provisioning requests with their dedicated Eval Instances, or individual Labs evaluation access records.
- Source Records: linked records, missing/conflicting information, resolution actions.
- Activity: meaningful event history including source sync, assignment, change and closure.

Design: original, polished modern enterprise SaaS UI, clean hierarchy, restrained green/amber/red status signals with textual labels; dense but readable data tables, consistent filters and clear actions. No exact copying of a proprietary user interface. Prioritize meaningful information over decorative text. Make the experience usable at standard laptop presentation size and ensure key flows work with keyboard/mouse.

## 11. Synthetic data and panel walkthrough
Use fictional customer and employee names, fictional opportunities and plausible values; all source record contents are synthetic, including the externally hosted PurpleSuite datasets. Do not include confidential information, real employee lists, secrets or private employer URLs in MVP records or artifacts.

Target seed size (illustrative, not a reason to delay delivery):
- 3 geos, all 6 US major areas, multiple EMEA/APAC countries.
- 10 SE managers, 60 SEs, 120 accounts, 145 opportunities.
- 170 POVs, comprising 84 active, 16 planned and 70 closed; additional On Hold examples may be seeded by adjusting this illustrative split.
- Among the 70 closed: approximately 51 Technical Wins, 9 Technical Losses, 6 Inconclusive and 4 Cancelled, yielding an illustrative 85% technical win rate among decided evaluations.
- Use deliberately unequal team outcomes, POV durations, workload, missing/ambiguous records, commercial conversion/lag and risk events.
- Include Moveworks on every seeded POV. Use exact, approved ServiceNow product names for additional catalog entries rather than illustrative names. Include multi-product engagements when those entries are available.
- Seed dates across several periods relative to the baseline date; default views should have meaningful current-period data with reproducible scenarios.
- Seed opportunity links, both environment types, multiple POVs per opportunity, planned-to-provisioned matches, replacement instances, ambiguous candidates and missing plans. In hybrid mode use synchronized Purple CRM references. Exercise invented or unknown CRM IDs in isolated negative fixtures and mocked tests, not in normally generated hybrid data.
- Include labeled synthetic organization mappings, a staffed POV with prime, ServiceNow and collaborating SEs, dated effort, a paired request whose instances arrive separately, distinct Labs grants sharing a sandbox, and a Technical Win with preserved evidence and closure attribution.
- A staged local source update should add an environment that matches an existing planned/active POV plus an intentionally unmatched environment, for example one referencing a valid opportunity but lacking evidence to link to or discover a POV. Do not create or edit a PurpleSuite record for this scenario. An unchanged re-sync must be demonstrably idempotent.
- Provide a confirmed admin-only reset. Offline fixture mode restores the same baseline. In hybrid mode rebuild local workspace state and synthetic records against the last accepted imported data, retaining successful Purple snapshots. A reset makes no PurpleSuite calls and never alters external records. It cannot roll back changes independently made at the source.

Panel walkthrough:
1. Executive spots a region/team with declining technical win rate and long POV duration; drills to actionable records.
2. Manager identifies uneven capacity and reassigns an open POV. Current workload updates; contributor effort and earlier closure attribution do not move.
3. Administrator shows read-only Purple CRM and Purple Pages sync status and how records relate, then runs the staged synthetic Eval Instances sync. Both dedicated platforms from a paired request link to one POV; an unmatched record is surfaced and re-sync creates no duplicates. If using Offline fixture mode, identify it explicitly and record live verification separately.
4. Manager reviews an overdue strategic engagement with missing success criteria and sees a relevant alert; authorized user resolves/escalates the issue.
5. The prime SE closes an evaluation as Technical Win with recorded evidence; metrics update, and a CRM opportunity with an open stage remains pending until commercial resolution.
6. Show an opportunity with multiple engagements and verify it is counted only once in commercial value/conversion.

## 12. Scope and deployment constraints
The MVP must be a functional, maintainable application, not only static screens. User edits, staffing history, effort, closures and evidence, links, source syncs and notification state must persist across page refresh and application restart. It must be possible to reset the synthetic workspace and repeat the workflow.

Build locally on Windows using Factory's workspace; store the project in GitHub and deploy the MVP to Railway. Keep the approved React, Vite, TypeScript, Express and SQLite stack in one Railway service with a persistent volume. Initialize safely without wiping data on redeploy, document the mount/database paths and verify persistence after redeployment. Use Railway's generated HTTPS URL. The approved, existing PurpleSuite endpoints are source dependencies, not new deployment services. Do not add other hosted services, a separate database service or a custom domain. Target about $5–10/month additional hosting, subject to actual metered usage; do not add paid services without Ian's approval. Local run remains the fallback if hosting fails.

Out of scope: AppSmith (account access restrictions), external writes, live ServiceNow/Dynamics/SharePoint/Labs API connections, enterprise SSO, real customer data, real emails/Slack delivery, and full enterprise-grade production security/scalability. Simulated persona switching is not real authentication; do not represent it as such. If publicly hosted, require the approved shared MVP sign-in, show fictional data only, and keep secrets out of the repository and client. The hosted MVP uses read-only access to synthetic source data and is not an enterprise production installation.

## 13. Functional acceptance criteria
The following are MVP success tests; have Droid produce the technical test approach.
- Navigation and actions respect the selected persona and scope. Non-admins cannot access Integrations or Settings, including via direct navigation.
- SE can create a planned POV, update information, add success criteria, select additional ServiceNow products and close only with a valid outcome/completion date/rationale.
- Every manually created, seeded or discovered POV has Moveworks. It cannot be removed by an edit or by changing the catalog. Additional ServiceNow products remain selectable without double-counting POVs.
- One prime Moveworks SE is accountable for a staffed POV. A named ServiceNow SE and other collaborators can access their permitted detail and log their own effort, but cannot change execution, close, reassign, resolve sources or access admin features solely by contributing. Verify allowed and denied direct actions, and that removing a contributor revokes participation-based access without deleting earlier effort.
- Manager reassignment and contributor changes are recorded with actor and time. Reassignment immediately updates current team/SE views and workload without moving historical closure attribution or earlier effort. Verify before- and after-reassignment report rows, read-only historical drill-downs, and no access to the current POV outside the viewer's scope.
- Effort persists per SE, POV and work date. Edits update the same daily entry. Rollups agree by engagement, SE, recorded team, product and evaluation type; multiple product selections do not multiply combined effort.
- Import/matching is stable across repeated synchronization. A paired request's dedicated instances link to a single POV even if received in separate batches; replacements do not add POVs, and conflicting member links are flagged. Labs access grants sharing one sandbox stay distinct; neither is linked or counted by the sandbox ID.
- Live and synthetic adapters pass the same normalized contract checks. Test stable reference and exact-name agreement, conflicting names/IDs, ambiguous name pairs, and dependent synthetic generation against imported CRM IDs. No invalid match can create a new CRM identity or silently change a link.
- An authentication failure, unavailable source or incomplete pull reports the failure without changing the last successful time, snapshot, link or progress marker. Labels, counts, last successful synchronization and sanitized errors are visible only to administrators.
- Labs are not falsely flagged for missing dedicated Eval Instances; planned engagements are not falsely flagged for not yet being provisioned.
- Source issues can be resolved in allowed POV records, without granting integration admin access.
- When required SE or hierarchy data is absent, the synthetic mapping is labeled and fills only its designated organizational fields. Missing CRM stage, value, outcome or close date remains unknown; the mapping cannot create or change an authoritative commercial fact.
- Risk notifications reflect data/status/rules; repeated synchronization does not make repeated identical alerts.
- Reject closure without a responsible team, or without a prime SE except when an authorized manager cancels an evaluation before its first assignment. Verify that this exception preserves the team, completion date and rationale without individual SE credit, and cannot be used after clearing a prior assignment.
- A Technical Win closure stores the success criteria results, champion acknowledgment status, supporting notes, objections and commercial next steps alongside the closure and its accountable SE/team. Pending or unrecorded acknowledgment does not prevent closure. The evidence and attribution survive reload and later checklist or staffing changes without an approval workflow or a CRM write.
- Technical win rate uses only decided technical outcomes in the denominator and reports all four outcome counts; commercial conversion and values deduplicate by opportunity and use the first recorded win date across reporting periods. Date filters, product filters and organizational filters work and drill down to the relevant cohort.
- Metrics update following actual edits, reassignments, and closure; editing source data via staged sync and reconciliation produces demonstrable changes.
- State persists after refreshing/restarting; the admin reset is repeatable against a fixed baseline and never makes external calls; hosted deployment persists the database across redeploy.
- Standard automated CI and headless Business Logic Assurance run on fixed fixtures and mocked API responses without PurpleSuite credentials or availability. Separately verify both live adapters locally and on Railway with read-only credentials against the approved synthetic sources. If only Offline fixture mode is verified, label it and report live smoke tests as unverified.
- UI has no dead core controls, broken data paths, unintended overflow or confusing empty states; verify key flows locally and on deployed application.

## 14. Factory lifecycle evidence and delivery
The panel requires a small tool and an explanation of the entire SDLC. Reserve time for actual Factory feature use, not only application building. Ask Droid to propose an implementation plan and map it to the following:
- **Technical plan:** take this business brief to a scoped technical design, proposed architecture, test plan, prioritized milestones and clear acceptance criteria. Have Ian review material choices.
- **Agent Readiness:** inspect the repository and identify gaps; improve agent instructions and developer workflow, document setup/test/build commands and reflect actual readiness changes.
- **Workstreams:** delegate a coherent larger goal to a real Factory Workstream, with separable deliverables and clear success criteria; capture how agents divided, integrated and validated the work. Do not substitute normal sequential prompting for actual Workstream use.
- **Implementation and tests:** incremental milestones with a runnable build, tests for deduplication, metric calculations, role visibility and persistence; validate actual workflows.
- **Pull request and Droid Code Review:** use a Git branch/PR; run actual Droid review, capture genuine findings or review results, address valid findings, and re-run tests. Merge only when ready. Preserve links and artifacts to show the panel.
- **Headless Droid:** use actual non-interactive `droid exec` for Business Logic Assurance on both manual and trusted protected-main triggers. Keep deterministic checks independent of PurpleSuite availability and credentials. Store the Factory CI credential securely, avoid unintended writes, and capture each observed outcome.
- **Hosted deployment:** deploy merged code to Railway via GitHub, configure persistent data, verify end-to-end flows, and show the hosted MVP in the panel walkthrough. Keep local fallback and deployment/recovery instructions.
- **MVP delivery evidence:** preserve the repository/PR, readiness improvements, Workstream artifacts, review and remediation evidence, CI output, deployed URL and walkthrough sequence. Record sanitized live smoke outcomes separately from fixture, CI and headless results. Distinguish what is complete from what is simulated or deferred. Do not fabricate evidence.

The panel build segment is 15 minutes. Keep the walkthrough concise: frame the problem and users, show a high-value end-to-end workflow, and explain how Factory took the MVP through plan, readiness, Workstreams, actual review, headless automation, merged PR and deployment. Reserve time for questions.

## 15. Approved operational decisions and release dependencies
- Moveworks is required and is the only preconfigured product until the approved list of additional ServiceNow product names is available.
- Manual registration of planned POVs is included as the default to support capacity planning; duplicate checks and explicit matching are required.
- On 2026-12-19, Ian approved the [operational decisions](docs/technical-plan.md#approved-operational-decisions) on ownership and cancellation before assignment, contributor access, Technical Win evidence, and effort attribution. There are no remaining material functional decisions for the MVP.
- Bootstrap publication and the first formal Factory readiness assessment are approved following local scaffold verification. Workstream setup, application features and deployment require separate approval. Use the [verified PurpleSuite handoff](docs/purplesuite-integration-handoff.md); authorized read-only access and the separate live smokes remain release gates. The optional ServiceNow catalog is not required for the scaffold or fixture-backed core.
- Keep the approved stack, shared adapter interface, reconciliation rules and deployment topology. Choose the smallest schema and test setup that meet the requirements. Escalate any required material scope, schedule or architecture change before making it.
