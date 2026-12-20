import type {
  CrmAccount,
  CrmOpportunity,
  EvalInstance,
  EvalRequest,
  LabsGrant,
  PurplePlan,
  SourceAdapter,
  SourceRecord,
} from "../contracts/sources.ts";

export const FIXTURE_KEYS = {
  accounts: {
    planned: "fixture-account-lantern",
    won: "fixture-account-kite",
    ambiguous: "fixture-account-orbit",
    unmatched: "fixture-account-fern",
  },
  opportunities: {
    planned: "fixture-opp-lantern",
    won: "fixture-opp-kite",
    lost: "fixture-opp-orbit-loss",
    ambiguousDuplicate: "fixture-opp-orbit-duplicate",
    unmatched: "fixture-opp-fern",
  },
  plans: {
    planned: "fixture-plan-lantern",
    namesOnly: "fixture-plan-kite",
    ambiguous: "fixture-plan-orbit",
  },
  plannedPov: "fixture-pov-lantern",
  requests: {
    planned: "fixture-request-lantern",
    unmatched: "fixture-request-fern",
  },
  members: {
    serviceNow: "fixture-instance-lantern-sn",
    moveworks: "fixture-instance-lantern-mw",
    replacement: "fixture-instance-lantern-sn-replacement",
  },
  grants: {
    first: "fixture-grant-kite-a",
    second: "fixture-grant-kite-b",
  },
  sandbox: "fixture-sandbox-kite-shared",
} as const;

export const FIXTURE_SEED_ANCHOR = "2026-06-15";
export const FIXTURE_STAGES = [
  "baseline",
  "servicenow",
  "moveworks",
  "replacement",
] as const;
export type FixtureStage = (typeof FIXTURE_STAGES)[number];

const lantern = {
  accountId: FIXTURE_KEYS.accounts.planned,
  opportunityId: FIXTURE_KEYS.opportunities.planned,
  accountName: "Paper Lantern Transit",
  opportunityName: "Dispatch Helpdesk",
};
const kite = {
  accountId: FIXTURE_KEYS.accounts.won,
  opportunityId: FIXTURE_KEYS.opportunities.won,
  accountName: "Copper Kite Observatory",
  opportunityName: "Observatory Service Desk",
};
const orbit = {
  accountId: FIXTURE_KEYS.accounts.ambiguous,
  opportunityId: FIXTURE_KEYS.opportunities.lost,
  accountName: "Ginger Orbit Textiles",
  opportunityName: "Mill Support Pilot",
};
const fern = {
  accountId: FIXTURE_KEYS.accounts.unmatched,
  opportunityId: FIXTURE_KEYS.opportunities.unmatched,
  accountName: "Velvet Fern Cartography",
  opportunityName: "Atlas Team Assist",
};

const fixture = { provenance: "fixture", revision: "1" } as const;
const accounts: CrmAccount[] = [
  {
    ...fixture,
    kind: "account",
    key: { source: "purple_crm", externalId: lantern.accountId },
    name: lantern.accountName,
    geo: "AMS",
    country: "US",
    usMajorArea: "Commercial",
  },
  {
    ...fixture,
    kind: "account",
    key: { source: "purple_crm", externalId: kite.accountId },
    name: kite.accountName,
    geo: "EMEA",
    country: "GB",
  },
  {
    ...fixture,
    kind: "account",
    key: { source: "purple_crm", externalId: orbit.accountId },
    name: orbit.accountName,
    geo: "APAC",
    country: "NZ",
  },
  {
    ...fixture,
    kind: "account",
    key: { source: "purple_crm", externalId: fern.accountId },
    name: fern.accountName,
    geo: "AMS",
    country: "CA",
  },
];

const opportunities: CrmOpportunity[] = [
  {
    ...fixture,
    kind: "opportunity",
    key: { source: "purple_crm", externalId: lantern.opportunityId },
    accountId: lantern.accountId,
    name: lantern.opportunityName,
    stage: "Evaluation",
    outcome: "pending",
    valueCents: 10_000_000,
    forecastCloseOn: "2026-07-15",
  },
  {
    ...fixture,
    kind: "opportunity",
    key: { source: "purple_crm", externalId: kite.opportunityId },
    accountId: kite.accountId,
    name: kite.opportunityName,
    stage: "Closed Won",
    outcome: "won",
    valueCents: 10_000_000,
    closedWonCents: 8_250_000,
    closedOn: "2026-05-20",
  },
  {
    ...fixture,
    kind: "opportunity",
    key: { source: "purple_crm", externalId: orbit.opportunityId },
    accountId: orbit.accountId,
    name: orbit.opportunityName,
    stage: "Closed Lost",
    outcome: "lost",
    valueCents: 6_000_000,
    closedOn: "2026-06-10",
  },
  {
    ...fixture,
    kind: "opportunity",
    key: {
      source: "purple_crm",
      externalId: FIXTURE_KEYS.opportunities.ambiguousDuplicate,
    },
    accountId: orbit.accountId,
    name: orbit.opportunityName,
  },
  {
    ...fixture,
    kind: "opportunity",
    key: { source: "purple_crm", externalId: fern.opportunityId },
    accountId: fern.accountId,
    name: fern.opportunityName,
  },
];

const plannedPlanKey = {
  source: "purple_pages",
  externalId: FIXTURE_KEYS.plans.planned,
} as const;
const plans: PurplePlan[] = [
  {
    ...fixture,
    kind: "plan",
    key: plannedPlanKey,
    relationship: lantern,
    canonicalPovId: FIXTURE_KEYS.plannedPov,
    title: "Dispatch Helpdesk evaluation plan",
    scope:
      "Answer fictional dispatch policy questions and route unresolved requests.",
    criteria: [
      {
        sourceId: "fixture-criterion-dispatch",
        text: "Route test requests to the correct fictional queue",
        target: "9 of 10",
        mandatory: true,
      },
    ],
  },
  {
    ...fixture,
    kind: "plan",
    key: { source: "purple_pages", externalId: FIXTURE_KEYS.plans.namesOnly },
    relationship: {
      accountName: kite.accountName,
      opportunityName: kite.opportunityName,
    },
    title: "Observatory Service Desk evaluation plan",
    scope: "Explore service desk triage with fictional telescope schedules.",
  },
  {
    ...fixture,
    kind: "plan",
    key: { source: "purple_pages", externalId: FIXTURE_KEYS.plans.ambiguous },
    relationship: {
      accountName: orbit.accountName,
      opportunityName: orbit.opportunityName,
    },
    title: "Mill Support Pilot evaluation plan",
  },
];

const request: EvalRequest = {
  ...fixture,
  kind: "eval_request",
  key: { source: "eval_instances", externalId: FIXTURE_KEYS.requests.planned },
  relationship: lantern,
  canonicalPovId: FIXTURE_KEYS.plannedPov,
  planKey: plannedPlanKey,
  status: "requested",
  requestedOn: "2026-06-08",
  applicablePlatforms: ["servicenow", "moveworks"],
};

const unmatchedRequest: EvalRequest = {
  ...fixture,
  kind: "eval_request",
  key: {
    source: "eval_instances",
    externalId: FIXTURE_KEYS.requests.unmatched,
  },
  relationship: fern,
  status: "requested",
  requestedOn: "2026-06-15",
  applicablePlatforms: ["servicenow", "moveworks"],
  evidenceOfNewEngagement: false,
};

const serviceNow: EvalInstance = {
  ...fixture,
  kind: "eval_instance",
  key: {
    source: "eval_instances",
    externalId: FIXTURE_KEYS.members.serviceNow,
  },
  relationship: lantern,
  requestKey: request.key,
  platform: "servicenow",
  status: "provisioned",
  provisionedOn: "2026-06-09",
};

const moveworks: EvalInstance = {
  ...fixture,
  kind: "eval_instance",
  key: { source: "eval_instances", externalId: FIXTURE_KEYS.members.moveworks },
  relationship: lantern,
  requestKey: request.key,
  platform: "moveworks",
  status: "provisioned",
  provisionedOn: "2026-06-11",
};

const replacement: EvalInstance = {
  ...fixture,
  kind: "eval_instance",
  key: {
    source: "eval_instances",
    externalId: FIXTURE_KEYS.members.replacement,
  },
  relationship: lantern,
  requestKey: request.key,
  platform: "servicenow",
  status: "provisioned",
  provisionedOn: "2026-06-15",
};

const evalStages: Record<FixtureStage, (EvalRequest | EvalInstance)[]> = {
  baseline: [],
  servicenow: [request, serviceNow],
  moveworks: [request, serviceNow, moveworks],
  replacement: [
    request,
    {
      ...serviceNow,
      status: "retired",
      retiredOn: "2026-06-15",
      revision: "2",
    },
    moveworks,
    replacement,
    unmatchedRequest,
  ],
};

const grants: LabsGrant[] = [
  {
    ...fixture,
    kind: "labs_grant",
    key: { source: "labs", externalId: FIXTURE_KEYS.grants.first },
    relationship: kite,
    sandboxReference: FIXTURE_KEYS.sandbox,
    status: "granted",
    grantedOn: "2026-06-12",
    evidenceOfNewEngagement: true,
  },
  {
    ...fixture,
    kind: "labs_grant",
    key: { source: "labs", externalId: FIXTURE_KEYS.grants.second },
    relationship: kite,
    sandboxReference: FIXTURE_KEYS.sandbox,
    status: "granted",
    grantedOn: "2026-06-15",
    evidenceOfNewEngagement: true,
  },
];

function fixedAdapter<Row extends SourceRecord>(
  source: Row["key"]["source"],
  records: readonly Row[],
): SourceAdapter<Row> {
  return {
    source,
    async pull() {
      return { records: structuredClone(records) };
    },
  };
}

export function createFixtureSourceAdapters(stage: FixtureStage = "baseline") {
  return {
    crm: fixedAdapter("purple_crm", [...accounts, ...opportunities]),
    pages: fixedAdapter("purple_pages", plans),
    evalInstances: fixedAdapter("eval_instances", evalStages[stage]),
    labs: fixedAdapter("labs", stage === "replacement" ? grants : []),
  };
}
