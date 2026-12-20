# Plan workspace contract

## API and permissions

All routes are under `/api`. Existing session/role checks remain server-side. There is no new directory endpoint or provider write.

- `GET /povs/:povId/sources`: existing full POV read only; contributors still cannot read source records. Adds `availablePlans`, `canLinkPlan`, `canApplyPlan`, `workspaceRevision`, and `scopeProvenance`. `canLinkPlan` is false on closed POVs.
- `POST /povs/:povId/plans/:externalId/link`: body `{ expectedRevision: string | null, reason: string }`. Existing `canResolvePovSource` permission, open target required. Returns `{status: "linked" | "unchanged"}`.
- `POST /povs/:povId/plans/:externalId/apply`: body `{ expectedRevision: string | null, expectedWorkspaceRevision: string, reason: string }`. Primary SE execution permission only, linked plan required. Returns `{status: "applied" | "unchanged"}`.

Reason is nonblank, at most 500 characters. Expected revision must be explicitly supplied, including null if the source has none. Workspace revision is the 64-character SHA-256 of current scope and ordered editable criteria.

## Source DTO

`availablePlans` contains accepted plans on the current CRM opportunity, unlinked or linked to this POV, with valid unique CRM relationship, no canonical mismatch and no open source conflict. Each item is `{id, title, scope?, criteria?, revision: string | null, linked: boolean}`. Exact unique name pairs identify an opportunity only; linking to the selected POV is explicit, never an automatic name match.

Existing `plans` gains nullable `revision`. `scopeProvenance` is null or `{planId, revision, appliedAt, actorId}`, representing the last applied input, not a claim that later manual content remains source-owned. Working criteria gain nullable `source: {planId, revision, criterionId, position}`. Imported editable text is trimmed like manual saves. Manual execution saves retain provenance where a unique criterion definition (text, target and mandatory status) remains unchanged, including after reorder or deletion; changed criterion definitions lose current import provenance. Immutable application/audit history remains.

Two distinct plan IDs can link to one same-opportunity POV. Applying one does not merge another. A different POV's existing link cannot be moved through this action. Closed, wrong-opportunity, ambiguous relationship, canonical mismatch and source-conflict targets fail safely.

## Manual edits and concurrency

Initial apply requires empty local scope and criteria. A subsequent changed plan (even with a null or unchanged revision) requires current editable content to equal the last applied snapshot. Source and workspace revisions are checked inside the write transaction. Replaying the latest applied source ID/revision and normalized scope/criteria snapshot is a no-op, including after manual edits. An earlier snapshot may legitimately recur (X → Y → X), creating a new immutable application; only an identical latest application is a replay. Manual content still blocks a new apply. CRM facts, source records, products, staffing, lifecycle and provider records are not changed by apply. Audit records retain source ID/revision, selected criteria provenance, actor and reason.

Errors: `plan_revision_changed`, `workspace_revision_changed`, `manual_plan_content_conflict`, `incompatible_plan_target`, `plan_not_linked`, `plan_content_not_editable`, plus existing role/visibility errors.

## Existing people DTOs

No people visibility expansion. Existing eligible `staffing.candidates` and `staffing.teams[].candidates` gain `practice: "AI Foundry" | "Core SE" | null`. Existing `staffing.contributorCandidates` and assigned `detail.contributors` gain nullable `practice`, `teamId`, `teamName`. Primary picker uses enclosing responsible team, contributor picker uses explicit contributor team metadata. Practice is not a team or permission.

Example contributor candidate: `{id: "practice-foundry-international", name: "Rowan Lake", practice: "AI Foundry", teamId: "fixture-team-observatory", teamName: "Core"}`.

Startup migrations are schema-only and preserve existing people, teams, organization scope, approved v1 mappings, POVs and history. Normal initialization stores the original Dispatch SE and Observatory SE directory; Devon remains on the original Observatory team ID. Normal Hybrid reset preserves the directory and reapplies the same approved v1 set. New initialization adds four fictional directory SEs, one per existing team per practice.

Server read models display `fixture-team-dispatch` as Moveworks and `fixture-team-observatory` as Core across registry, staffing, people, effort, closure, notifications and reporting. IDs, stored names, affiliations, historical attribution and permissions are unchanged. AI Foundry is a separate team only in the explicit cohort. Known seeded/generated POV IDs with their exact unchanged generated titles receive normalized display titles without demo wording; user edits, other POV IDs and authentic CRM names are preserved. New generated POVs use the normalized titles. No startup data rewrite is involved.

The explicit isolated 24-POV setup uses `config/plan-backed-staffing.json` (v2), not the normal `config/hybrid-staffing.json` (v1). Inside one write transaction it sets Moveworks/Core/AI Foundry teams, assigns all primary SEs to Moveworks and adds six Foundry plus six Core contributors. Existing different approvals or nonempty registries are refused. These directory changes never run at startup.

## Verification ownership

Source owns plan module, migrations, queries, source DTOs, `Sources.tsx` and source client requests. UI consumes the enriched existing People/contributor DTOs after source checkpoint. Tests use Offline fixtures/mocks and local HTTP only. Verification owns final integrated browser acceptance. No push, deployment or hosted data modification is authorized.
