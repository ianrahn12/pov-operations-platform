import assert from "node:assert/strict";
import test from "node:test";
import {
  createPurpleCrmAdapter,
  createPurplePagesAdapter,
  type PurpleFetch,
  PurpleReadError,
} from "../src/sources/purple/index.ts";

const config = {
  baseUrl: "https://marketplace.moveworks.com/api/purple-suite",
  instanceId: "fixture-instance",
  apiToken: "fixture-not-a-token",
};
const accountName = "Aster Prism Cooperative";
const opportunityName = `${accountName} | Triage pilot`;
const revision = "2026-08-04T09:15:00.000Z";
const noteRevision = "2026-08-06T11:30:00.000Z";
const laterNoteRevision = "2026-08-08T15:30:00.000Z";
const empty = { data: [], total: 0, nextCursor: null };
const account = {
  id: "fake-account",
  name: accountName,
  owner: "ignored@example.test",
  territory: "ignored",
  updatedAt: revision,
};
const openOpportunity = {
  id: "fake-open",
  name: opportunityName,
  accountId: account.id,
  owner: "ignored@example.test",
  stage: "qualification",
  closeDate: "2026-09-13T03:00:00+04:00",
  amount: 1234.56,
  currency: "USD",
  probability: 99,
  updatedAt: revision,
};
const wonOpportunity = {
  ...openOpportunity,
  id: "fake-win",
  name: `${accountName} | Citation pilot`,
  stage: "closed_won",
  closeDate: "2026-08-02T23:30:00.000Z",
  amount: 4500,
};
const accountNote = {
  id: "fake-account-note",
  type: "note",
  accountId: account.id,
  updatedAt: noteRevision,
  subject: `POVOPS_ACCOUNT_V1 ${JSON.stringify({
    dataset: "POVOPS_PURPLE_V1",
    accountKey: "not-an-account-id",
    aeEmail: "account-ae@example.test",
    geo: "AMS",
    country: "US",
    usMajorArea: "Commercial",
    primeSE: "not-a-verified-owner",
  })}`,
};

function opportunityNote(
  id: string,
  opportunityId: string,
  fields: Record<string, unknown>,
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    type: "note",
    accountId: account.id,
    updatedAt: noteRevision,
    subject: `POVOPS_OPPORTUNITY_V1 ${JSON.stringify({
      dataset: "POVOPS_PURPLE_V1",
      crmOpportunityId: opportunityId,
      opportunityKey: "not-an-opportunity-id",
      ...fields,
    })}`,
    ...overrides,
  };
}

function page(
  data: unknown[],
  total = data.length,
  nextCursor: string | null = null,
) {
  return { data, total, nextCursor };
}

type Route =
  "/crm/accounts" | "/crm/opportunities" | "/crm/activities" | "/pages/pages";
type FixtureReply = (
  route: Route,
  cursor: string | null,
  init: RequestInit,
) => Response | Promise<Response>;

function fakeFetch(reply: FixtureReply) {
  const calls: Array<[Route, string | null]> = [];
  const fetch: PurpleFetch = async (url, init) => {
    assert.equal(url.origin, "https://marketplace.moveworks.com");
    assert.equal(url.username || url.password || url.hash, "");
    const route = url.pathname.slice("/api/purple-suite".length) as Route;
    const limits = {
      "/crm/accounts": "100",
      "/crm/opportunities": "20",
      "/crm/activities": "100",
      "/pages/pages": "20",
    };
    assert.equal(url.pathname, `/api/purple-suite${route}`);
    assert.equal(url.searchParams.get("limit"), limits[route]);
    assert.ok(
      [...url.searchParams.keys()].every(
        (key) => key === "limit" || key === "cursor",
      ),
    );
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "error");
    assert.equal(init.body, undefined);
    assert.equal(init.signal?.aborted, false);
    const headers = new Headers(init.headers);
    assert.equal(headers.get("Authorization"), `Bearer ${config.apiToken}`);
    assert.equal(headers.get("X-Instance-ID"), config.instanceId);
    const cursor = url.searchParams.get("cursor");
    calls.push([route, cursor]);
    return reply(route, cursor, init);
  };
  return { calls, fetch };
}

function crmFixture(opportunities: unknown[], activities: unknown[]) {
  return fakeFetch((route) => {
    switch (route) {
      case "/crm/accounts":
        return Response.json(page([account]));
      case "/crm/opportunities":
        return Response.json(page(opportunities));
      case "/crm/activities":
        return Response.json(page(activities));
      default:
        assert.fail("Unexpected route for CRM.");
    }
  });
}

function errorCode(code: PurpleReadError["code"]) {
  return (error: unknown) => {
    assert.ok(error instanceof PurpleReadError);
    assert.equal(error.code, code);
    assert.equal(error.cause, undefined);
    assert.doesNotMatch(
      error.message,
      /private text|fixture-instance|fixture-not-a-token/,
    );
    return true;
  };
}

test("CRM pulls every cursor chain and safely replays native rows plus separate note revisions", async () => {
  let wonNoteRevision = noteRevision;
  const cursor = "opaque/+ &= ?#";
  const provider = fakeFetch((route, next) => {
    switch (route) {
      case "/crm/accounts":
        assert.equal(next, null);
        return Response.json(page([account]));
      case "/crm/opportunities":
        if (next === null)
          return Response.json(page([openOpportunity], 2, cursor));
        assert.equal(next, cursor);
        return Response.json(page([wonOpportunity], 2));
      case "/crm/activities":
        if (next === null) return Response.json(page([accountNote], 3, cursor));
        assert.equal(next, cursor);
        return Response.json(
          page(
            [
              opportunityNote("fake-open-note", openOpportunity.id, {
                aeEmail: "opportunity-ae@example.test",
                notes: "Synthetic open deal context.",
                actualCloseDate: null,
                actualWonAmount: null,
              }),
              opportunityNote(
                "fake-win-note",
                wonOpportunity.id,
                {
                  notes: ["Synthetic closed deal context."],
                  actualCloseDate: "2026-08-03T00:30:00+01:00",
                  actualWonAmount: 4100.23,
                },
                { updatedAt: wonNoteRevision },
              ),
            ],
            3,
          ),
        );
      default:
        assert.fail("Unexpected route for CRM.");
    }
  });
  const adapter = createPurpleCrmAdapter(config, provider.fetch);
  assert.equal(adapter.source, "purple_crm");
  const first = await adapter.pull();
  assert.deepEqual(first, {
    records: [
      {
        key: { source: "purple_crm", externalId: account.id },
        kind: "account",
        provenance: "live",
        name: accountName,
        revision,
        ae: "account-ae@example.test",
        geo: "AMS",
        country: "US",
        usMajorArea: "Commercial",
        note: { sourceId: "fake-account-note", revision: noteRevision },
      },
      {
        key: { source: "purple_crm", externalId: openOpportunity.id },
        kind: "opportunity",
        provenance: "live",
        accountId: account.id,
        name: opportunityName,
        revision,
        stage: "qualification",
        outcome: "pending",
        valueCents: 123456,
        forecastCloseOn: "2026-09-12",
        ae: "opportunity-ae@example.test",
        notes: ["Synthetic open deal context."],
        closedOn: null,
        closedWonCents: null,
        note: { sourceId: "fake-open-note", revision: noteRevision },
      },
      {
        key: { source: "purple_crm", externalId: wonOpportunity.id },
        kind: "opportunity",
        provenance: "live",
        accountId: account.id,
        name: wonOpportunity.name,
        revision,
        stage: "closed_won",
        outcome: "won",
        valueCents: 450000,
        closedWonCents: 410023,
        closedOn: "2026-08-02",
        notes: ["Synthetic closed deal context."],
        note: { sourceId: "fake-win-note", revision: noteRevision },
      },
    ],
  });
  const firstCalls = provider.calls.slice();
  assert.deepEqual(firstCalls, [
    ["/crm/accounts", null],
    ["/crm/opportunities", null],
    ["/crm/opportunities", cursor],
    ["/crm/activities", null],
    ["/crm/activities", cursor],
  ]);
  assert.deepEqual(await adapter.pull("not-a-pagination-cursor"), first);
  assert.deepEqual(provider.calls.slice(firstCalls.length), firstCalls);
  wonNoteRevision = laterNoteRevision;
  const after = await adapter.pull();
  const won = after.records[2];
  assert.equal(won.revision, revision);
  assert.deepEqual(won.key, first.records[2].key);
  assert.deepEqual(won.note, {
    sourceId: "fake-win-note",
    revision: laterNoteRevision,
  });
});

test("CRM leaves unverified metadata, missing actuals, and unknown-stage outcomes unknown", async () => {
  const opportunities = [
    { ...openOpportunity, id: "wrong-account-note" },
    { ...wonOpportunity, id: "duplicate-notes" },
    { ...wonOpportunity, id: "missing-won-amount" },
    { ...openOpportunity, id: "unknown-stage", stage: "future_stage" },
    {
      ...openOpportunity,
      id: "missing-stage",
      stage: undefined,
      currency: "EUR",
    },
    { ...openOpportunity, id: "closed-lost", stage: "closed_lost" },
    { ...wonOpportunity, id: "conflicting-actual-date" },
    { ...wonOpportunity, id: "invalid-note", amount: 4.001 },
  ];
  const provider = crmFixture(opportunities, [
    { ...accountNote, subject: "POVOPS_ACCOUNT_V1 not-json" },
    {
      ...accountNote,
      id: "wrong-dataset",
      subject:
        'POVOPS_ACCOUNT_V1 {"dataset":"OTHER","aeEmail":"incorrect@example.test"}',
    },
    { ...accountNote, id: "wrong-activity-type", type: "call" },
    opportunityNote(
      "wrong-account",
      "wrong-account-note",
      {
        notes: "Do not join this note.",
      },
      { accountId: "different-account" },
    ),
    opportunityNote("duplicate-a", "duplicate-notes", { actualWonAmount: 4 }),
    opportunityNote("duplicate-b", "duplicate-notes", { actualWonAmount: 5 }),
    opportunityNote("actual-date-only", "missing-won-amount", {
      actualCloseDate: "2026-08-02",
    }),
    opportunityNote("not-an-outcome", "unknown-stage", {
      actualWonAmount: 10,
      actualCloseDate: "2026-08-02",
    }),
    opportunityNote("loss-date", "closed-lost", {
      actualCloseDate: "2026-08-03",
      actualWonAmount: 40,
    }),
    opportunityNote("wrong-date", "conflicting-actual-date", {
      actualCloseDate: "2026-08-01",
    }),
    opportunityNote("invalid-date", "invalid-note", {
      actualCloseDate: "2026-02-31",
      actualWonAmount: 40,
    }),
  ]);
  const { records } = await createPurpleCrmAdapter(
    config,
    provider.fetch,
  ).pull();
  const [
    acc,
    wrong,
    duplicate,
    missing,
    unknown,
    noStage,
    lost,
    conflict,
    invalid,
  ] = records;
  assert.equal(acc.note, undefined);
  assert.equal(acc.ae, undefined);
  assert.equal(wrong.note, undefined);
  assert.equal(duplicate.note, undefined);
  assert.ok(missing.kind === "opportunity");
  assert.equal(missing.closedOn, "2026-08-02");
  assert.equal(missing.valueCents, 450000);
  assert.equal(missing.closedWonCents, undefined);
  assert.ok(unknown.kind === "opportunity");
  assert.equal(unknown.stage, "future_stage");
  assert.equal(unknown.outcome, null);
  assert.equal(unknown.forecastCloseOn, undefined);
  assert.equal(unknown.closedOn, undefined);
  assert.equal(unknown.closedWonCents, undefined);
  assert.ok(noStage.kind === "opportunity");
  assert.equal(noStage.outcome, undefined);
  assert.equal(noStage.valueCents, undefined);
  assert.ok(lost.kind === "opportunity");
  assert.equal(lost.outcome, "lost");
  assert.equal(lost.closedOn, "2026-08-03");
  assert.equal(lost.closedWonCents, undefined);
  assert.equal(lost.forecastCloseOn, undefined);
  assert.ok(conflict.kind === "opportunity");
  assert.equal(conflict.closedOn, undefined);
  assert.ok(invalid.kind === "opportunity");
  assert.equal(invalid.note, undefined);
  assert.equal(invalid.closedWonCents, undefined);
  assert.equal(invalid.valueCents, undefined);
});

test("CRM rejects unknown account membership and overlapping source identities", async () => {
  for (const opportunity of [
    { ...openOpportunity, accountId: "not-in-this-complete-pull" },
    { ...openOpportunity, id: account.id },
  ]) {
    const provider = crmFixture([opportunity], []);
    await assert.rejects(
      createPurpleCrmAdapter(config, provider.fetch).pull(),
      errorCode("invalid_response"),
    );
  }
});

const library = {
  id: "fake-library",
  title: "POV Operations | Synthetic plan library",
  parent_id: null,
  content: [],
};

function block(type: string, ...pieces: string[]) {
  return {
    type,
    content: pieces.map((text) => ({
      type: "text",
      text,
      styles: { bold: true },
    })),
  };
}

const plan = {
  id: "fake-page",
  parent_id: library.id,
  title: "Synthetic triage plan",
  updatedAt: noteRevision,
  lastEditedAt: "untrusted client timestamp",
  content: [
    block("heading", "Engagement ", "overview"),
    block("paragraph", "Customer: ", accountName),
    block("paragraph", "Opportunity: ", accountName, " | ", "Triage pilot"),
    block("paragraph", "POV type: Traditional POV"),
    block("paragraph", "Prime SE: Fictional participant"),
    block("heading", "Business objectives"),
    block("paragraph", "Customer: Ignore fields outside the overview"),
    block("heading", "Technical scope"),
    block(
      "bulletListItem",
      "Capability: Citation | Evaluation scope: Articles",
    ),
    block("paragraph", "Use mock triage requests."),
    block("heading", "Technical success criteria"),
    block(
      "bulletListItem",
      "Acceptance criterion: Preserve ",
      "A | B",
      " choices | Target: 18 of 20 | Mandatory: Yes, security gate | Documented result: Not tested",
    ),
    block(
      "bulletListItem",
      "Acceptance criterion: Optional feedback | Target: 2 responses | Mandatory: No | Documented result: In progress | Evidence notes: Three mock notes | no live results",
    ),
    block("paragraph", "Evidence: Synthetic scope-level evidence."),
    block("heading", "Technical win and handoff"),
    block("paragraph", "Evidence: Not a source criterion result."),
  ],
};

test("Pages replays complete lists, preserving exact names, criteria, and independent page identities", async () => {
  let currentPlan = plan;
  const secondPlan = {
    ...plan,
    id: "second-fake-page",
    title: "Separate source plan",
  };
  const conflictingPlan = {
    ...plan,
    id: "mismatched-plan",
    content: [
      block("heading", "Engagement overview"),
      block("paragraph", "Customer: Another fictional account"),
      block("paragraph", "Opportunity: ", opportunityName),
      block("heading", "Technical success criteria"),
    ],
  };
  const provider = fakeFetch((route, cursor) => {
    assert.equal(route, "/pages/pages");
    if (cursor === null) return Response.json(page([currentPlan], 4, "next"));
    assert.equal(cursor, "next");
    return Response.json(page([library, secondPlan, conflictingPlan], 4));
  });
  const adapter = createPurplePagesAdapter(
    { ...config, baseUrl: `${config.baseUrl}/` },
    provider.fetch,
  );
  assert.equal(adapter.source, "purple_pages");
  const result = await adapter.pull();
  assert.equal("nextCheckpoint" in result, false);
  assert.equal(result.records.length, 3);
  const [first, second, conflicting] = result.records;
  assert.deepEqual(first, {
    key: { source: "purple_pages", externalId: plan.id },
    kind: "plan",
    provenance: "live",
    revision: noteRevision,
    title: plan.title,
    relationship: { accountName, opportunityName },
    scope:
      "Capability: Citation | Evaluation scope: Articles\nUse mock triage requests.",
    criteria: [
      {
        text: "Preserve A | B choices",
        target: "18 of 20",
        mandatory: true,
        result: "Not tested",
      },
      {
        text: "Optional feedback",
        target: "2 responses",
        mandatory: false,
        result: "In progress",
        evidence: "Three mock notes | no live results",
      },
    ],
    evidence: "Synthetic scope-level evidence.",
  });
  assert.notDeepEqual(second.key, first.key);
  assert.deepEqual(second.relationship, first.relationship);
  assert.deepEqual(conflicting.relationship, {
    accountName: "Another fictional account",
    opportunityName,
  });
  assert.deepEqual(conflicting.criteria, []);
  assert.equal(conflicting.canonicalPovId, undefined);
  assert.deepEqual(await adapter.pull("not-a-pagination-cursor"), result);
  assert.deepEqual(provider.calls, [
    ["/pages/pages", null],
    ["/pages/pages", "next"],
    ["/pages/pages", null],
    ["/pages/pages", "next"],
  ]);
  currentPlan = {
    ...plan,
    title: "Renamed source plan",
    updatedAt: laterNoteRevision,
  };
  const updated = (await adapter.pull()).records[0];
  assert.deepEqual(updated.key, first.key);
  assert.equal(updated.title, currentPlan.title);
  assert.equal(updated.revision, laterNoteRevision);
});

test("Pages accepts numbered section prefixes with the same exact-section output as unnumbered headings", async () => {
  const prefixes: Record<string, string> = {
    "Engagement overview": "1. ",
    "Technical scope": "3 - ",
    "Technical success criteria": "6) ",
  };
  const numbered = {
    ...plan,
    content: plan.content.map((item) => {
      const text = item.content.map((piece) => piece.text).join("");
      return item.type === "heading" && prefixes[text]
        ? block("heading", prefixes[text], text)
        : item;
    }),
  };
  const pull = (row: typeof plan) =>
    createPurplePagesAdapter(
      config,
      fakeFetch(() => Response.json(page([library, row]))).fetch,
    ).pull();
  const expected = await pull(plan);
  assert.deepEqual(await pull(numbered), expected);
  assert.equal(expected.records[0]?.criteria?.length, 2);
  assert.equal(expected.records[0]?.relationship.accountName, accountName);
});

test("Pages rejects near-miss required overview titles instead of fuzzy matching", async () => {
  for (const heading of [
    "1. Engagement overview notes",
    "Engagement overview notes",
    "Part 1. Engagement overview",
  ]) {
    const row = {
      ...plan,
      content: [block("heading", heading), ...plan.content.slice(1)],
    };
    await assert.rejects(
      createPurplePagesAdapter(
        config,
        fakeFetch(() => Response.json(page([library, row]))).fetch,
      ).pull(),
      errorCode("invalid_response"),
    );
  }
});

test("Pages rejects a numbered section duplicating the unnumbered section", async () => {
  for (const heading of [
    "1. Engagement overview",
    "3 - Technical scope",
    "6) Technical success criteria",
  ]) {
    const row = {
      ...plan,
      content: [...plan.content, block("heading", heading)],
    };
    await assert.rejects(
      createPurplePagesAdapter(
        config,
        fakeFetch(() => Response.json(page([library, row]))).fetch,
      ).pull(),
      errorCode("invalid_response"),
    );
  }
});

test("successful empty lists stay distinct from authentication or authorization failures", async () => {
  const provider = fakeFetch(() => Response.json(empty));
  assert.deepEqual(
    await createPurpleCrmAdapter(config, provider.fetch).pull(),
    { records: [] },
  );
  assert.deepEqual(
    await createPurplePagesAdapter(config, provider.fetch).pull(),
    { records: [] },
  );
  for (const status of [401, 403]) {
    const failure = fakeFetch((route) =>
      route === "/crm/activities"
        ? new Response("private text", { status })
        : Response.json(empty),
    );
    await assert.rejects(
      createPurpleCrmAdapter(config, failure.fetch).pull(),
      errorCode("authentication"),
    );
    assert.deepEqual(failure.calls, [
      ["/crm/accounts", null],
      ["/crm/opportunities", null],
      ["/crm/activities", null],
    ]);
    const pagesFailure = fakeFetch(
      () => new Response("private text", { status }),
    );
    await assert.rejects(
      createPurplePagesAdapter(config, pagesFailure.fetch).pull(),
      errorCode("authentication"),
    );
  }
});

test("cursor loops, duplicate IDs, and partial lists stop the pull", async (t) => {
  const cases = {
    "cursor loop": [
      page([plan], 3, "again"),
      page([{ ...plan, id: "different" }], 3, "again"),
    ],
    "repeated row ID": [page([plan], 2, "again"), page([plan], 2)],
    "early terminal cursor": [page([plan], 2)],
    "changed total": [page([plan], 3, "again"), page([library], 2)],
    "empty nonterminal page": [page([], 1, "again")],
    "cursor after reaching total": [page([plan], 1, "again")],
    "excess rows": [page([plan, library], 1)],
  };
  for (const [label, responses] of Object.entries(cases)) {
    await t.test(label, async () => {
      let index = 0;
      const provider = fakeFetch(() => Response.json(responses[index++]));
      await assert.rejects(
        createPurplePagesAdapter(config, provider.fetch).pull(),
        errorCode("incomplete_pull"),
      );
      assert.equal(index, responses.length);
    });
  }
  const partialNotes = fakeFetch((route) =>
    Response.json(
      route === "/crm/accounts"
        ? page([account])
        : route === "/crm/opportunities"
          ? page([openOpportunity])
          : page([accountNote], 2),
    ),
  );
  await assert.rejects(
    createPurpleCrmAdapter(config, partialNotes.fetch).pull(),
    errorCode("incomplete_pull"),
  );
});

test("the transport rejects unverified bases, redirects, malformed data, and partial HTTP responses", async () => {
  for (const baseUrl of [
    "https://example.test/api/purple-suite",
    `${config.baseUrl}?target=elsewhere`,
  ]) {
    assert.throws(
      () => createPurplePagesAdapter({ ...config, baseUrl }),
      errorCode("configuration"),
    );
  }
  assert.throws(
    () => createPurplePagesAdapter({ ...config, apiToken: "private text\n" }),
    errorCode("configuration"),
  );
  const examples: Array<[() => Response, PurpleReadError["code"]]> = [
    [() => Response.redirect("https://example.test", 307), "unavailable"],
    [() => Response.json(empty, { status: 206 }), "incomplete_pull"],
    [() => new Response("private text"), "invalid_response"],
    [() => Response.json({ data: [], total: 0 }), "invalid_response"],
    [() => Response.json({ ...empty, total: "0" }), "invalid_response"],
    [
      () => Response.json(page([{ title: "No identity", content: [] }])),
      "invalid_response",
    ],
    [
      () =>
        Response.json(
          page([
            { ...plan, content: [{ type: "paragraph", content: [{}] }] },
            library,
          ]),
        ),
      "invalid_response",
    ],
    [
      () => Response.json(page([{ ...plan, content: [] }, library])),
      "invalid_response",
    ],
  ];
  for (const [response, code] of examples) {
    const provider = fakeFetch(response);
    await assert.rejects(
      createPurplePagesAdapter(config, provider.fetch).pull(),
      errorCode(code),
    );
    assert.equal(provider.calls.length, 1);
  }
  const network = fakeFetch(() => {
    throw new Error("private text");
  });
  await assert.rejects(
    createPurplePagesAdapter(config, network.fetch).pull(),
    errorCode("unavailable"),
  );
});

test("a full pull is bounded by page count, declared and streamed size, and a deadline", async (t) => {
  let index = 0;
  const manyPages = fakeFetch(() => {
    index++;
    return Response.json(
      page([{ ...plan, id: `fake-${index}` }], 30, `cursor-${index}`),
    );
  });
  await assert.rejects(
    createPurplePagesAdapter(config, manyPages.fetch).pull(),
    errorCode("limit_exceeded"),
  );
  assert.equal(index, 25);
  const declared = fakeFetch(
    () =>
      new Response("{}", {
        headers: { "content-length": String(3 * 1024 * 1024) },
      }),
  );
  await assert.rejects(
    createPurplePagesAdapter(config, declared.fetch).pull(),
    errorCode("limit_exceeded"),
  );
  const streamed = fakeFetch(
    () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(1024 * 1024));
            controller.enqueue(new Uint8Array(1024 * 1024));
            controller.enqueue(new Uint8Array(1));
            controller.close();
          },
        }),
      ),
  );
  await assert.rejects(
    createPurplePagesAdapter(config, streamed.fetch).pull(),
    errorCode("limit_exceeded"),
  );
  const oversizedCursor = fakeFetch(() =>
    Response.json(page([plan], 2, "a".repeat(4097))),
  );
  await assert.rejects(
    createPurplePagesAdapter(config, oversizedCursor.fetch).pull(),
    errorCode("limit_exceeded"),
  );
  assert.equal(oversizedCursor.calls.length, 1);
  let pageNumber = 0;
  const padding = "a".repeat(1_900_000);
  const largePull = fakeFetch(() => {
    pageNumber++;
    return Response.json(
      page(
        [{ id: `fake-large-${pageNumber}`, padding }],
        9,
        pageNumber < 9 ? `cursor-${pageNumber}` : null,
      ),
    );
  });
  await assert.rejects(
    createPurplePagesAdapter(config, largePull.fetch).pull(),
    errorCode("limit_exceeded"),
  );
  assert.equal(pageNumber, 9);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal: AbortSignal | null | undefined;
  const slow = fakeFetch((_route, _cursor, init) => {
    signal = init.signal;
    return new Promise<Response>(() => {});
  });
  const pull = createPurplePagesAdapter(config, slow.fetch).pull();
  t.mock.timers.tick(20_000);
  await assert.rejects(pull, errorCode("timeout"));
  assert.equal(signal?.aborted, true);
});
