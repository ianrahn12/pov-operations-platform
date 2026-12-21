**Risk tier: MATERIAL.** This change adds database migrations and new plan link/apply write paths. It also changes Eval Instances sync behavior, staffing and registration screens, and reporting filters.

**Truncated input:** the supplied diff stops at 60,000 bytes, partway through `config/plan-backed-staffing.json`. The rest of the change was not visible, including server code, migrations and tests. Points below marked "repository at HEAD" come from reading the current files, not from the diff itself.

## 1. Change summary
- **Workspace:** `/my-workspace` replaces the separate POV Registry page, and `/povs` still opens the same view. A new View filter narrows the list to All, Primary SE or Contributor. Personal effort and notifications move onto the same page. The Register a POV form is now collapsed at the bottom of the page.
- **Plan selection (new):** users can link an accepted Purple Pages plan from the same CRM opportunity to a POV. They can then apply it to the POV's editable scope and success criteria. Both actions require a reason and use revision checks. They return new error codes such as `manual_plan_content_conflict` and `workspace_revision_changed`.
- **Eval Instances sync:** the client no longer offers the "advance" and "replay" stage controls, only a single Sync action. Staged retirement and replacement scenarios are now test-only. Per the repository at HEAD, the server still accepts `advance` and `replay` actions (`src/application/workspace-sources.ts`), and demo setup still calls `advance`.
- **Database (repository at HEAD):** migrations 002–005 do the following:
  - add `people.practice`;
  - add source-provenance columns to `success_criteria`;
  - add a `plan_applications` table;
  - replace its unique index twice, ending with a non-unique history index.

  Migration 003 does nothing to the schema (`SELECT 1`), and the plan contract document describes startup migrations as schema-only.
- **New cohort setup:** a script, `scripts/plan-backed-setup.mjs`, populates a disposable Hybrid database from `config/plan-backed-staffing.json` (staffing manifest v2) inside one transaction.
- **Display labels:** "Prime SE" becomes "Primary SE" and "Team" becomes "Responsible team". People pickers show each person's team and practice. One legacy alert reason is relabeled on display only, and the stored text is unchanged.
- **Reporting:** filters move into a collapsible panel, and every dimension now supports multiple selections (previously only Products did).

## 2. Business and user impact
- **POV registration:** the form is still available to eligible users but now starts collapsed, so users may not notice it. Users and runbooks that relied on the old "POV Registry" navigation link or the post-login landing on `/povs` now land on `/my-workspace`.
- **Staffing:** the controls now sit higher on the detail page. The labels change, but permissions do not expand according to the README and the plan contract. A person's practice is shown for information only and is not a team or a permission.
- **Execution content:** applying a plan writes to the POV's scope and success criteria. These are the rules that protect manual edits:
  - The first apply requires empty local scope and criteria.
  - A later apply requires the current content to match the last applied snapshot.
  - Replaying the latest application changes nothing.

  CRM facts, products, staffing and lifecycle should not change.
- **Source sync:** administrators lose the staged Eval Instances demo controls. The README now states that repeating a sync keeps the same IDs and adds nothing.
- **Reporting:** filter URLs can now carry several values per dimension. Selections that are no longer in scope stay visible as "Unavailable selection".

## 3. Affected components
- **Client:** `Workspace.tsx`, `RegistryViews.tsx`, `PovOperations.tsx`, `Sources.tsx`, `ReportingView.tsx`, `source-api.ts` and `workspace-api.tsx`. New helper files: `workspace-filters.ts`, `report-filter-options.ts`, `people-labels.ts` and `alert-labels.ts`. Stylesheets: `reporting.css` and `styles.css`.
- **Server (repository at HEAD, not seen in the diff):** `src/application/plan-workspaces.ts`, `plan-backed-population.ts` and `workspace-sources.ts`. Also `src/web/sources.ts`, `src/contracts/source-workspace.ts`, and `src/db/migrations.ts` with migrations 002–005.
- **Configuration and scripts:** `config/plan-backed-staffing.json` and `scripts/plan-backed-setup.mjs`.
- **Documentation:** `README.md` and `docs/plan-workspace-contract.md`.

## 4. Test evidence
- Readiness CI passed: [CI run 50676518653](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50676518653).
- The tests touched by this change could not be confirmed because the diff was truncated. Related test files exist at HEAD: `test/plan-workspaces.test.ts`, `test/plan-backed-population.test.ts`, `test/stable-eval-sync.test.ts` and `test/workspace-sources.test.ts`.
- There is no evidence of browser, live source, deployment or Business Logic Assurance results, and none is claimed here.

## 5. Regression risks
- **Migrations on existing databases:**
  - Migrations 002–005 run on every existing database at startup.
  - Migration 004 builds a unique index over the content of `plan_applications`, and migration 005 then drops it. On upgraded databases this sequence should be harmless, but it is worth confirming.
  - A database that reaches version 5 cannot be opened by an older build, which makes rollback harder.
- **Plan apply:** a mistake in the manual-edit or revision checks could overwrite success criteria that users edited by hand.
- **Eval Instances sync:** the server still supports staged actions while the UI no longer offers them. Repeated syncs must keep the same request and instance IDs and links, and Labs grants must stay unaffected.
- **Hybrid directory:** the v2 cohort changes must not leak into normal Hybrid setup or reset. These should keep the v1 mappings and Devon's Observatory membership.
- **My workspace:** the Primary SE and Contributor views depend on the `/workspaces/my` relationship data. If that request fails, the whole page will not load, including the registration form.
- **Reporting:** multi-select values in the URL could change dashboard totals or break existing bookmarked filters.

## 6. Recommended post-deployment checks
These are recommendations only and have not been performed.
1. Confirm the service starts on a copy of an existing database, the schema reaches version 5, and `/healthz` returns ok.
2. As each view, open `/my-workspace` and `/povs`. Check the All, Primary SE and Contributor views, that the result counts look right, and that the registration form opens and creates a Planned POV.
3. Assign a primary SE and an additional contributor, and confirm the team and practice labels and that permissions are unchanged.
4. As an administrator, run Sync Eval Instances twice and confirm that the counts and IDs do not change. Run Sync Labs as well.
5. On a test POV, link a plan, then apply it. Make a manual edit and confirm that a second apply is blocked with the conflict message.
6. In Reporting, apply several values in more than one dimension. Confirm that the totals and drilldowns match expectations and that Clear filters resets them.
7. Confirm that Hybrid reset still uses the v1 staffing file and that `plan-backed-setup.mjs` refuses to run on a database that already has POVs.
