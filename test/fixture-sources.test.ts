import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  EvalInstance,
  EvalRequest,
  LabsGrant,
  SourceKey,
} from "../src/contracts/sources.ts";
import {
  createFixtureSourceAdapters,
  FIXTURE_KEYS,
  FIXTURE_STAGES,
} from "../src/sources/fixtures.ts";
import {
  type AcceptedCrmPair,
  generateSyntheticSources,
  type SyntheticEnvironmentInput,
} from "../src/sources/synthetic.ts";

test("offline CRM and Pages preserve authoritative facts and independent relationship evidence", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => {
    throw new Error("Offline fixtures must not fetch");
  });
  const { crm, pages } = createFixtureSourceAdapters();
  const [{ records: crmRecords }, { records: plans }] = await Promise.all([
    crm.pull(),
    pages.pull(),
  ]);
  assert.equal(crm.source, "purple_crm");
  assert.equal(pages.source, "purple_pages");
  assert.equal(crmRecords.length, 9);
  assert.equal(plans.length, 3);
  for (const row of [...crmRecords, ...plans]) {
    assert.equal(row.provenance, "fixture");
  }
  const accounts = crmRecords.filter((record) => record.kind === "account");
  const opportunities = crmRecords.filter(
    (record) => record.kind === "opportunity",
  );
  const outcomes = opportunities.flatMap((row) => row.outcome ?? []);
  assert.deepEqual(outcomes, ["pending", "won", "lost"]);
  const won = opportunities.find(
    ({ key }) => key.externalId === FIXTURE_KEYS.opportunities.won,
  );
  assert.equal(won?.valueCents, 10_000_000);
  assert.equal(won?.closedWonCents, 8_250_000);
  assert.equal(won?.closedOn, "2026-05-20");

  const [valid, namesOnly, ambiguous] = plans;
  assert.equal(valid.canonicalPovId, FIXTURE_KEYS.plannedPov);
  assert.notEqual(valid.key.externalId, valid.relationship.opportunityId);
  assert.equal(valid.relationship.accountId, FIXTURE_KEYS.accounts.planned);
  assert.equal(
    valid.relationship.opportunityId,
    FIXTURE_KEYS.opportunities.planned,
  );
  assert.ok(valid.criteria?.[0]?.mandatory);
  for (const [plan, expectedIds] of [
    [valid, [FIXTURE_KEYS.opportunities.planned]],
    [namesOnly, [FIXTURE_KEYS.opportunities.won]],
    [
      ambiguous,
      [
        FIXTURE_KEYS.opportunities.lost,
        FIXTURE_KEYS.opportunities.ambiguousDuplicate,
      ],
    ],
  ] as const) {
    const matches = opportunities.filter(
      (opportunity) =>
        opportunity.name === plan.relationship.opportunityName &&
        accounts.some(
          (account) =>
            account.key.externalId === opportunity.accountId &&
            account.name === plan.relationship.accountName,
        ),
    );
    assert.deepEqual(
      matches.map(({ key }) => key.externalId),
      expectedIds,
    );
  }
  for (const plan of [namesOnly, ambiguous]) {
    assert.equal(plan.relationship.accountId, undefined);
    assert.equal(plan.relationship.opportunityId, undefined);
    assert.equal(plan.canonicalPovId, undefined);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("offline stages replay full snapshots and retain separate member and access identities", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => {
    throw new Error("Offline fixture stages must not fetch");
  });
  const { members, grants } = FIXTURE_KEYS;
  const expectedMembers = [
    [],
    [members.serviceNow],
    [members.serviceNow, members.moveworks],
    [members.serviceNow, members.moveworks, members.replacement],
  ];
  for (const [index, stage] of FIXTURE_STAGES.entries()) {
    const sources = createFixtureSourceAdapters(stage);
    const evalBatch = await sources.evalInstances.pull();
    const labBatch = await sources.labs.pull();
    const evalRows = evalBatch.records;
    const rows = evalRows.filter((row) => row.kind === "eval_instance");
    assert.deepEqual(
      rows.map(({ key }) => key.externalId),
      expectedMembers[index],
    );
    assert.ok(
      [...evalRows, ...labBatch.records].every(
        (row) => row.provenance === "fixture",
      ),
    );
    assert.deepEqual(await sources.evalInstances.pull("prior"), evalBatch);
    assert.deepEqual(
      await createFixtureSourceAdapters(stage).labs.pull(),
      labBatch,
    );
    if (stage === "baseline") assert.equal(evalRows.length, 0);
    if (stage !== "baseline") {
      const request = evalRows.find((row) => row.kind === "eval_request");
      assert.ok(request);
      assert.equal(request.key.externalId, FIXTURE_KEYS.requests.planned);
      assert.equal(request.canonicalPovId, FIXTURE_KEYS.plannedPov);
      assert.deepEqual(request.applicablePlatforms, [
        "servicenow",
        "moveworks",
      ]);
      for (const row of rows) {
        assert.notEqual(row.key.externalId, request.key.externalId);
        assert.deepEqual(row.requestKey, request.key);
        assert.deepEqual(row.relationship, request.relationship);
        assert.equal(row.canonicalPovId, undefined);
      }
    }
    if (stage !== "replacement") {
      assert.deepEqual(labBatch.records, []);
      continue;
    }
    assert.deepEqual(
      rows.map((row) => [row.platform, row.status, row.revision]),
      [
        ["servicenow", "retired", "2"],
        ["moveworks", "provisioned", "1"],
        ["servicenow", "provisioned", "1"],
      ],
    );
    const unmatched = evalRows.find(
      ({ key }) => key.externalId === FIXTURE_KEYS.requests.unmatched,
    );
    assert.equal(unmatched?.kind, "eval_request");
    assert.equal(
      unmatched.relationship.opportunityId,
      FIXTURE_KEYS.opportunities.unmatched,
    );
    assert.equal(unmatched.evidenceOfNewEngagement, false);
    assert.equal(unmatched.canonicalPovId, undefined);
    assert.deepEqual(
      labBatch.records.map(({ key }) => key.externalId),
      [grants.first, grants.second],
    );
    assert.ok(
      labBatch.records.every(
        (row) => row.sandboxReference === FIXTURE_KEYS.sandbox,
      ),
    );
    labBatch.records[0].key.externalId = "changed-by-consumer";
    assert.equal(
      (await sources.labs.pull()).records[0].key.externalId,
      grants.first,
    );
  }
  assert.equal(fetch.mock.callCount(), 0);
});

const crmPair: AcceptedCrmPair = {
  account: {
    key: { source: "purple_crm", externalId: "accepted-account" },
    kind: "account",
    name: "Fictional Hybrid Account",
    provenance: "live",
  },
  opportunity: {
    key: { source: "purple_crm", externalId: "accepted-opp" },
    kind: "opportunity",
    name: "Fictional Hybrid Opportunity",
    accountId: "accepted-account",
    provenance: "live",
  },
};
const relationship = {
  accountId: "accepted-account",
  opportunityId: "accepted-opp",
};
const planKey: SourceKey<"purple_pages"> = {
  source: "purple_pages",
  externalId: "accepted-plan",
};
const request: SyntheticEnvironmentInput<EvalRequest> = {
  kind: "eval_request",
  key: { source: "eval_instances", externalId: "generated-request" },
  relationship,
  planKey,
  status: "requested",
  applicablePlatforms: ["servicenow", "moveworks"],
};
const member: SyntheticEnvironmentInput<EvalInstance> = {
  kind: "eval_instance",
  key: { source: "eval_instances", externalId: "generated-member" },
  relationship,
  requestKey: request.key,
  platform: "servicenow",
  status: "provisioned",
  provisionedOn: "2026-06-09",
};
const grant: SyntheticEnvironmentInput<LabsGrant> = {
  kind: "labs_grant",
  key: { source: "labs", externalId: "generated-grant" },
  relationship,
  sandboxReference: "shared-sandbox",
  status: "granted",
};

test("hybrid generation retains supplied keys and uses an accepted Pages reference only as context", (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => {
    throw new Error("Hybrid environment generation must not fetch");
  });
  const secondGrant = {
    ...grant,
    key: { ...grant.key, externalId: "generated-grant-2" },
  };
  const input = {
    acceptedCrmPairs: [crmPair],
    acceptedPlans: [{ key: planKey, ...relationship }],
    requests: [request],
    members: [member],
    grants: [grant, secondGrant],
  };
  const result = generateSyntheticSources(input);
  assert.deepEqual(result, generateSyntheticSources(input));
  assert.deepEqual(result.deferred, []);
  assert.deepEqual(
    result.evalInstances.map(({ key }) => key),
    [request.key, member.key],
  );
  assert.deepEqual(
    result.labs.map(({ key }) => key),
    [grant.key, secondGrant.key],
  );
  const [generatedRequest, generatedMember] = result.evalInstances;
  assert.equal(generatedRequest.kind, "eval_request");
  assert.equal(generatedMember.kind, "eval_instance");
  assert.deepEqual(generatedMember.requestKey, request.key);
  assert.equal(generatedMember.provisionedOn, member.provisionedOn);
  assert.deepEqual(generatedRequest.planKey, planKey);
  assert.equal(generatedRequest.canonicalPovId, undefined);
  assert.equal(generatedRequest.evidenceOfNewEngagement, undefined);
  for (const row of [...result.evalInstances, ...result.labs]) {
    assert.equal(row.provenance, "synthetic");
    assert.deepEqual(row.relationship, {
      ...relationship,
      accountName: crmPair.account.name,
      opportunityName: crmPair.opportunity.name,
    });
  }
  const mismatched = generateSyntheticSources({
    ...input,
    acceptedPlans: [
      { key: planKey, ...relationship, opportunityId: "different-opp" },
    ],
  });
  assert.equal(mismatched.evalInstances[0].planKey, undefined);
  assert.deepEqual(
    mismatched.evalInstances[0].relationship,
    generatedRequest.relationship,
  );
  assert.equal(
    generateSyntheticSources({ ...input, acceptedPlans: [] }).evalInstances[0]
      .planKey,
    undefined,
  );
  assert.equal(fetch.mock.callCount(), 0);
});

test("hybrid generation defers unknown, mismatched, and offline CRM pairs without name fallback", () => {
  const badRequest = {
    ...request,
    relationship: { ...relationship, opportunityId: "unknown-opp" },
  };
  const badMember = {
    ...member,
    relationship: { ...relationship, accountId: "wrong-account" },
  };
  const offlinePair: AcceptedCrmPair = {
    account: {
      ...crmPair.account,
      provenance: "fixture",
      key: { ...crmPair.account.key, externalId: "offline-account" },
    },
    opportunity: {
      ...crmPair.opportunity,
      provenance: "fixture",
      accountId: "offline-account",
      key: { ...crmPair.opportunity.key, externalId: "offline-opp" },
    },
  };
  const badGrant = {
    ...grant,
    relationship: {
      accountId: "offline-account",
      opportunityId: "offline-opp",
    },
  };
  const input = {
    acceptedCrmPairs: [crmPair, offlinePair],
    acceptedPlans: [{ key: planKey, ...badRequest.relationship }],
    requests: [badRequest],
    members: [badMember],
    grants: [badGrant],
  };
  assert.deepEqual(generateSyntheticSources(input), {
    evalInstances: [],
    labs: [],
    deferred: [request, member, grant].map(({ key }) => ({
      key,
      reason: "unaccepted_crm_pair",
    })),
  });
  assert.deepEqual(
    generateSyntheticSources({ acceptedCrmPairs: [], grants: [grant] }),
    {
      evalInstances: [],
      labs: [],
      deferred: [{ key: grant.key, reason: "unaccepted_crm_pair" }],
    },
  );
  assert.deepEqual(
    generateSyntheticSources({
      acceptedCrmPairs: [
        {
          ...crmPair,
          opportunity: { ...crmPair.opportunity, accountId: "other-account" },
        },
      ],
      requests: [request],
    }).deferred,
    [{ key: request.key, reason: "unaccepted_crm_pair" }],
  );
});
