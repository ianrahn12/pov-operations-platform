# PurpleSuite integration handoff

**Verified 2026-12-19.** The existing synthetic Purple CRM and Purple Pages data supports the approved hybrid mode's CRM and plan inputs, with the mappings and exceptions below. It does not establish live readiness: the credential used for inspection can write, and an approved read-only credential has not been verified.

This handoff uses the primary build session's [technical plan](technical-plan.md) and [business requirements](<../POV_Operations_Business_Requirements (1).md>), including the final functional refinements approved on 2026-12-19. Relevant sections are requirements §§4–6, 9, 11–13 and the plan's source adapter contract. The MVP reads CRM and Pages only. Eval Instances and Labs are separate, application-generated sources. Nothing here changes the architecture, matching rules, or approved operating decisions.

## Access and read contract

Use the base `https://marketplace.moveworks.com/api/purple-suite`. The [credential guide](https://docs.moveworks.com/tool-studio/purplesuite/connect-tool-studio-to-purplesuite) specifies `Authorization: Bearer <PAT>` and `X-Instance-ID: <instance ID>`. Treat both values as secrets. The authenticated reads below reached the approved synthetic instance. Metadata and contract reads confirmed native CRM and Pages profiles. The instance reported expiry at **2026-12-26 21:55:51.835 UTC**. Per the guide, expired instances and their data are deleted; newly seeded records should not be assumed to retain the same IDs.

| Verified GET route | Observed data |
| --- | --- |
| `/instances/{instanceId}` and `/instances/{instanceId}/contracts/{app}` | Instance expiry; native profiles for `crm` and `pages`. Diagnostics, not source records. |
| `/crm/accounts` | 24 accounts. |
| `/crm/opportunities` | 36 opportunities; all point to a known account. |
| `/crm/activities` | 60 typed `note` records supplying the synthetic CRM fields described below. |
| `/pages/pages` | 26 pages: 25 POV plans and one library page. The list includes native rich-text content. |
| `/pages/pages/{id}` | The Banksia plan returned HTTP 200 with the same ID, parent and blocks as the list. The prior refresh also verified 24 in-place revisions by native page ID. |

The [CRM OpenAPI](https://marketplace.moveworks.com/api/purple-suite/contracts/crm/purplesuite/openapi.json) and [Pages OpenAPI](https://marketplace.moveworks.com/api/purple-suite/contracts/pages/purplesuite/openapi.json) describe the list envelope `{ data, total, nextCursor }`. With `limit=20`, the opportunity and page lists returned **20 + 16** and **20 + 6** rows respectively. Passing the opaque `nextCursor` with the same query completed each list with unique IDs, consistent `total`, and a terminal `nextCursor: null`. The account and activity pulls also completed with `limit=100`. The documented legacy default is 50; the maximum and service rate limits were not measured. The contracts also describe `$top`/`$skip`, which were not exercised here.

`nextCursor` is verified only for traversing a list, not for change tracking or deletion. No delta feed or tombstone contract was verified. Per the technical plan, an expired instance, auth failure, timeout, malformed envelope, truncation, or incomplete pull must not look like an empty successful pull or replace the last accepted data. No live failures were induced.

**Activation gate:** The standard instance PAT allows reads and writes, as both the guide and the earlier authorized synthetic seed/edit operations show. Restricting application methods to GET does not make that credential read-only. Verify a credential and scope that meet the approved read-only requirement before enabling hybrid mode. Provision secrets through the approved server environment and Railway secret settings only. No app-level local or Railway hybrid smoke has run.

## Purple CRM mapping

Record identity is the logical source and native `id`. For an opportunity, `accountId` is its relationship to `Account.id`, not the opportunity's identity. Names are display values, with no POV number in the current data.

The dataset has **24 account metadata notes** and **36 opportunity metadata notes**, one of each type per corresponding entity. These are CRM-owned fixture records, not registry defaults. In `Activity.subject`, the exact marker `POVOPS_ACCOUNT_V1` or `POVOPS_OPPORTUNITY_V1` is followed by a space and JSON with `dataset: "POVOPS_PURPLE_V1"`. Use `type: "note"` and the native `Activity.accountId`. For an opportunity note also read JSON `crmOpportunityId`, check it against `Opportunity.id`, and verify the note's `accountId` agrees with that opportunity. Fixture `accountKey` and `opportunityKey` are not provider IDs or POV IDs. Do not guess values when a note is missing, invalid, duplicated, or inconsistent.

| Requirement | Verified field and meaning |
| --- | --- |
| Account and opportunity names and membership | `Account.id`, `Account.name`, `Opportunity.id`, `Opportunity.accountId`, `Opportunity.name`. All 36 relationships verified. |
| Geography, country and US major area | Account note `geo`, `country` (two-letter code), `usMajorArea` (null outside the US), inherited through verified account membership. Native `territory` is coarser and does not supply these dimensions. Observed 12 AMS, 6 EMEA and 6 APAC accounts, all six US major areas, and six countries in each of EMEA and APAC. |
| AE | `aeEmail` in the respective CRM note. All note values are fictional and the account and opportunity agree in this dataset. Native `owner` is present but matches **0 of 24 accounts and 0 of 36 opportunities**. Earlier create and targeted patch did not set the intended AE there. Do not use native `owner`, a name from a Pages plan, or a local staffing mapping as the AE. |
| Sales stage and commercial outcome | Native `Opportunity.stage`. The four open stages observed are `prospecting` (3), `qualification` (12), `proposal` (6), and `negotiation` (6). `closed_won` (9) is won. `closed_lost` is a documented stage with **zero** current rows. An absent or unknown stage is not open, won, or lost. A pending *conversion* additionally requires a registry Technical Win. |
| Opportunity value | Native `Opportunity.amount` in major currency units and `currency: "USD"`. All 36 values passed the USD cents check. Convert to integer cents; do not use `probability` to weight reporting value. |
| Forecast vs actual close | Native `Opportunity.closeDate` is a forecast on the 27 open deals. Use the opportunity note's `actualCloseDate` for verified actual close. All nine wins have a recorded actual date agreeing with native `closeDate` by UTC date. Both actual fields are explicitly null on the 27 open deals. Do not turn a forecast into a commercial close. |
| Recorded won amount | Opportunity note `actualWonAmount`, a USD amount recorded separately from pipeline `amount`. Present on nine wins. Never fill a missing won amount from pipeline value. |
| Opportunity notes | Opportunity note JSON `notes` contains the commercial context. The native opportunity record has no dedicated notes field; `/crm/activities` is needed. |
| Revision/provenance | Native `updatedAt` is present on all accounts, opportunities and activities. A note is a separate source record with its own `id` and `updatedAt`; the opportunity timestamp alone does not establish that linked note content is unchanged. |

Sanitized example: `Banksia Field Logistics | Service desk triage` belongs to `Banksia Field Logistics`. It is in `qualification` with USD `439500` (`43950000` cents), native forecast close `2027-02-22` as a UTC calendar date, and null `actualCloseDate` and `actualWonAmount`.

There are no verified prime SE, contributor, manager, team or staff-hierarchy records in these CRM shapes. The approved, separately labeled synthetic staffing/hierarchy mappings can fill those missing fields for known CRM records, without replacing local assignments or any CRM-owned facts.

## Purple Pages mapping

`Page.id` is the source record reference, not a canonical POV number or a CRM foreign key. `parent_id` points to another **page**, not to an account or opportunity. The top-level `POV Operations | Synthetic plan library` is a directory, not a plan. Its 25 children use the approved nine-section template. No plan title or body carries a POV number, CRM ID, or legacy embedded `POVOPS_PLAN_V1` record. The library no longer carries the old `POVOPS_ENGAGEMENT_V1` crosswalk.

Content is `Page.content[]` containing `heading`, `paragraph` and `bulletListItem` blocks. Read the visible text of a block by joining its `content[].text` pieces in order; rich-text pieces also have `type` and `styles`. The current 1,505 plan blocks are flat and none has a block ID. There are no native typed criterion rows or stable criterion IDs. Native `updatedAt` was present on all 25 plan pages. `lastEditedAt` was present on 24 and the contract says it is client-set, not server-managed. Body `Last updated` and `Plan version` document the plan revision; they do not identify another engagement or guarantee a delta feed.

| Template fields and sections | Integration meaning |
| --- | --- |
| `Customer`, `Opportunity` in Engagement overview | Exact CRM display names. Each is a standalone labeled value. Take the whole value after the label; an opportunity name itself contains ` \| `. |
| `Plan version`, `Last updated`, `POV type`, `Plan status (documented snapshot)` | Documented version, UTC revision timestamp, `Traditional POV` or `Lab-based POV`, and snapshot status. Not canonical type, lifecycle, or an execution event. |
| Geography, Country, US major area, Owning team, Prime SE, and Evaluation team | Documented context and proposed fictional participants. CRM supplies authoritative commercial relationships and AE; these labels are not verified staffing IDs or role grants. |
| `Planned start`, `Actual start`, `Target completion`, Milestones and timeline | Documented planning dates and, where recorded, a snapshot start. Dates are ISO calendar dates or `Not recorded` for absent actual start; a milestone can have a date range. No authoritative completion date. |
| Business objectives, Technical scope, Risks/dependencies/next steps | Source text for objectives, capabilities, scope, and risks. Rows are labeled text (`Capability: … \| Evaluation scope: …`, for example), not catalog references or local risk records. |
| Evaluation environments and integrations | Documented dependencies/status, not provisioning. Traditional plans describe dedicated Moveworks and ServiceNow Eval Instances. Lab-based plans describe shared Labs and mock data/services. There are no usable request, instance, access grant, or sandbox relationships here. |
| Technical success criteria | `Acceptance criterion`, `Target`, `Mandatory`, `Documented result`, optional `Evidence notes`. `Yes, security gate` is a mandatory gate. Banksia has section-level `Evidence` rather than evidence notes on each row. Import as source criteria and documented results, not the mutable working checklist or frozen closure evidence. |
| Technical win and handoff | Documented `Outcome: Pending` and handoff considerations. Does not imply a win, completion, champion acknowledgment, or a commercial outcome. |

Sanitized example of actual block text from the Banksia plan:

```text
Customer: Banksia Field Logistics
Opportunity: Banksia Field Logistics | Service desk triage
Acceptance criterion: Cited IT answers | Target: At least 18 of 20 scripted answers are correct and cite the current approved article. | Mandatory: Yes | Documented result: Not tested
```

### Relationship and replay evidence

- **24 of 25 pages** have one exact account/opportunity name pair in CRM, covering **23 distinct opportunities**. No native stable CRM reference is exposed by these Pages records. Under the approved rules, the unique pair identifies the *opportunity*, not the *POV*. A provided but invalid or conflicting stable reference is an issue, not a reason to fall back to names.
- **Ferravale Components** has distinct Traditional and Lab-based source pages on `Ferravale Components | Service desk triage`, in `negotiation`. Preserve the two native page identities. This is evidence for multiple distinct plan sources and one commercial opportunity, not two automatically created registry POVs or two counts of its value.
- **Valemont Signal Works** has two opportunities called `Valemont Signal Works | Operations request reconciliation`, one in `prospecting` and one in `qualification`. Its page flags the duplicate. The one-time refresh verified the intended relationship internally, but the live page does not expose that reference. Do not choose by name or stage; surface it for authorized review and preserve any previously accepted local link. No source edit is required to exercise this case.
- The native ID survived each of the 24 retained page revisions in the refresh. The same ID is the replay identity even if title, content or version changes. This proves source identity, not application reconciliation or sync idempotence. The removed synthetic pages are no longer present; do not treat omissions from a live pull as automatic registry deletes.

## Coverage and remaining gaps

| Approved requirement | Evidence and limit |
| --- | --- |
| Approved CRM commercial inputs and org dimensions | Supported for the current synthetic data by the native and CRM note fields above. Without the note layer, AE, fine geography, commercial notes and separately recorded won amounts are not available as required. The live dataset can exercise open/won facts but not a Closed Lost reporting branch. |
| Documented plans and criteria, both evaluation types | 25 complete template bodies, 13 Traditional and 12 Lab-based, with 102 criteria rows. There are planned, active, partial and overdue snapshots. No current plan has zero criteria. A missing plan or criterion case must be exercised separately; an opportunity without a page does not by itself mean a missing required plan. |
| Cross-source reconciliation and replay | Native identities, membership, exact names, one repeated opportunity and one actionable ambiguity are available. Pages have no native CRM/POV foreign key in this dataset. Stable-reference conflict cases and failure/partial pull behavior still need fixture/mock tests. |
| Environments, staffing and execution | Generate Eval Instances requests and per-platform members, and individual Labs grants, from accepted CRM pairs as the plan requires. No authoritative environments come from Pages; AppSmith is out of scope. Contributor access, assignment history, effort attribution, cancellation before first assignment, Technical Win acknowledgment and evidence, and other registry decisions remain application-owned. The APIs do not establish these states or prove reporting behavior. |
| Live mode acceptance | Authorized scoped read-only access and separate local and Railway live adapter smokes remain unverified. Standard CI and headless assurance use deterministic fixtures/mocks. Offline fixture mode is explicit and does not count as a live pass. |

Only the unresolved mappings, cursor traversal, representative detail read and instance access were checked again for this handoff. The synthetic refresh and its read-back were prior work. No PurpleSuite records, source permissions, application features or primary plan files were changed during this review.
