import assert from "node:assert/strict";
import test from "node:test";
import { alertReasonLabel } from "../client/src/alert-labels.ts";
import { personLabel } from "../client/src/people-labels.ts";
import {
  appliedReportSelections,
  reportFilterChoices,
} from "../client/src/report-filter-options.ts";
import { filterWorkspaceRows } from "../client/src/workspace-filters.ts";
import type { RegistryRow } from "../src/contracts/registry.ts";
import {
  sourceNames,
  requiredSourceLabels,
  sourceStatusMessage,
} from "../src/contracts/source-workspace.ts";

test("owned source labels and retained status messages shorten without rewriting source content", () => {
  assert.equal(sourceNames.purple_crm, "CRM");
  assert.equal(sourceNames.purple_pages, "Pages");
  assert.deepEqual(Object.keys(sourceNames), [
    "purple_crm",
    "purple_pages",
    "eval_instances",
    "labs",
  ]);
  assert.equal(requiredSourceLabels.plan, "A Pages plan is not linked.");
  assert.equal(
    sourceStatusMessage(
      "Sync Purple CRM successfully before importing dependent records.",
    ),
    "Sync CRM successfully before importing dependent records.",
  );
  assert.equal(
    sourceStatusMessage(
      "The latest Purple CRM refresh failed. Retained records are last known.",
    ),
    "The latest CRM refresh failed. Retained records are last known.",
  );
  const sourceContent =
    "Customer compares Purple CRM and Purple Pages in its criteria.";
  assert.equal(sourceStatusMessage(sourceContent), sourceContent);
});

const primary: RegistryRow = {
  id: "opportunity-a",
  accountName: "Account A",
  opportunityName: "Opportunity A",
  povId: "primary",
  name: "Routing evaluation",
  lifecycle: "active",
  type: "traditional",
  primeSeName: "Same display name",
  teamName: "Team A",
  health: "at_risk",
  reconciliation: "incomplete",
  targetCompletionOn: "2026-12-30",
  productNames: ["Moveworks"],
};
const contributor: RegistryRow = {
  ...primary,
  povId: "contributor",
  name: "Knowledge evaluation",
  lifecycle: "planned",
  type: "labs",
};
const other: RegistryRow = {
  ...primary,
  povId: "other",
  health: "on_track",
};
const filters = {
  query: "",
  lifecycle: "",
  type: "",
  health: "",
  view: "",
};

test("unified workspace defaults to every authorized row, including non-owned manager rows", () => {
  const rows = [primary, contributor, other];
  assert.deepEqual(
    filterWorkspaceRows(rows, { owned: [], collaborating: [] }, filters),
    rows,
  );
  assert.deepEqual(
    filterWorkspaceRows(
      rows,
      { owned: [], collaborating: [] },
      { ...filters, view: "primary" },
    ),
    [],
  );
});

test("relationship filters use server row IDs, never names, and cannot add rows to the authorized list", () => {
  const relationships = {
    owned: [primary, { ...primary, povId: "not-authorized" }],
    collaborating: [contributor],
  };
  const rows = [primary, contributor, other];
  assert.deepEqual(
    filterWorkspaceRows(rows, relationships, { ...filters, view: "primary" }),
    [primary],
  );
  assert.deepEqual(
    filterWorkspaceRows(rows, relationships, {
      ...filters,
      view: "contributor",
    }),
    [contributor],
  );
});

test("workspace relationship, search, lifecycle, health and type filters intersect", () => {
  const relationships = { owned: [primary], collaborating: [contributor] };
  const rows = [primary, contributor, other];
  assert.deepEqual(
    filterWorkspaceRows(rows, relationships, {
      query: "  MOVeworks ",
      lifecycle: "active",
      health: "at_risk",
      type: "traditional",
      view: "primary",
    }),
    [primary],
  );
  assert.deepEqual(
    filterWorkspaceRows(rows, relationships, {
      ...filters,
      query: "no such POV",
    }),
    [],
  );
  assert.deepEqual(
    filterWorkspaceRows(rows, relationships, {
      ...filters,
      view: "contributor",
      type: "traditional",
    }),
    [],
  );
});

test("report choices retain every selected unavailable ID without duplicating available choices", () => {
  const choices = [
    { id: "team-a", label: "Team A" },
    { id: "team-b", label: "Team B" },
  ];
  const selected = ["team-a", "team-b", "missing-a", "missing-b"];
  const options = reportFilterChoices(choices, selected);
  assert.deepEqual(
    options.map(({ id }) => id),
    ["team-a", "team-b", "missing-a", "missing-b"],
  );
  assert.deepEqual(
    options.slice(2).map(({ label }) => label),
    ["Unavailable selection", "Unavailable selection"],
  );
  assert.equal(choices.length, 2);
  assert.equal(selected.length, 4);
});

test("unused report filters stay closed, while date, repeated selections and non-default comparison remain discoverable", () => {
  assert.equal(appliedReportSelections({ filters: {}, group: "team" }), 0);
  assert.equal(
    appliedReportSelections({
      filters: {
        from: "2026-01-01",
        to: "2026-12-31",
        team: ["team-a", "team-b"],
        se: ["se-a", "se-b"],
        product: ["moveworks"],
      },
      group: "month",
    }),
    8,
  );
  assert.equal(appliedReportSelections({ filters: {}, group: "product" }), 1);
});

test("People labels omit null practice and missing team metadata without inferring either", () => {
  assert.equal(
    personLabel({ name: "Riley Finch", practice: null }),
    "Riley Finch",
  );
  assert.equal(
    personLabel({ name: "Rowan Lake", practice: null, teamName: null }),
    "Rowan Lake",
  );
});

test("contributor labels use their own explicit team, independently of the POV responsible team", () => {
  assert.equal(
    personLabel({ name: "Rowan Lake", practice: null, teamName: "AI Foundry" }),
    "Rowan Lake · Team: AI Foundry",
  );
  assert.equal(
    personLabel({ name: "Sage Linden", practice: null, teamName: "Core" }),
    "Sage Linden · Team: Core",
  );
});

test("People labels preserve distinct practice but do not repeat identical team and practice", () => {
  assert.equal(
    personLabel({
      name: "Quinn Vale",
      practice: "AI Foundry",
      teamName: "AI Foundry",
    }),
    "Quinn Vale · Team: AI Foundry",
  );
  assert.equal(
    personLabel({
      name: "Ellis Cove",
      practice: "Core SE",
      teamName: "Moveworks",
    }),
    "Ellis Cove · Team: Moveworks · Practice: Core SE",
  );
  assert.equal(
    personLabel({ name: "Ellis Cove", practice: "Core SE" }),
    "Ellis Cove · Practice: Core SE",
  );
});

test("legacy stored alert reasons are relabelled for display only", () => {
  assert.equal(
    alertReasonLabel("Assign an accountable prime SE."),
    "Assign a primary SE.",
  );
  assert.equal(alertReasonLabel("Target date passed."), "Target date passed.");
  for (const reason of [
    "constructor",
    "toString",
    "__proto__",
    "hasOwnProperty",
    "valueOf",
  ])
    assert.equal(alertReasonLabel(reason), reason);
});
