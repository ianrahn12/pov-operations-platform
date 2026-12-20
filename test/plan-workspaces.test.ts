import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express, { type ErrorRequestHandler } from "express";
import { createRegistry, WorkspaceError } from "../src/application/registry.ts";
import { createPlanWorkspaces } from "../src/application/plan-workspaces.ts";
import { sourceReconciliation } from "../src/application/source-reconciliation.ts";
import {
  createWorkspaceSources,
  initializeSourceWorkspace,
} from "../src/application/workspace-sources.ts";
import type { Actor } from "../src/authorization/policy.ts";
import type { PurplePlan } from "../src/contracts/sources.ts";
import { migrateDatabase } from "../src/db/migrations.ts";
import { openDatabase } from "../src/db/database.ts";
import { registryStore } from "../src/db/registry-store.ts";
import { writeTransaction } from "../src/db/transactions.ts";
import { FIXTURE_KEYS } from "../src/sources/fixtures.ts";
import { sourcesRouter } from "../src/web/sources.ts";

const at = "2026-12-20T12:00:00.000Z";
const owner: Actor = { id: "fixture-se", role: "se", managedTeamIds: [] };
const admin: Actor = { id: "fixture-admin", role: "admin", managedTeamIds: [] };
const manager: Actor = {
  id: "fixture-manager",
  role: "manager",
  managedTeamIds: ["fixture-team-dispatch"],
};
const collaborator: Actor = {
  id: "practice-foundry-international",
  role: "se",
  managedTeamIds: [],
};
const denied = (code: string) => (error: unknown) =>
  error instanceof WorkspaceError && error.code === code;

test("null source revision, unchanged replacement and partial apply rollback preserve working state", async (t) => {
  const { db, plans, povId, plan, accept, input, store } = await setup();
  t.after(() => db.close());
  const nullPlan = {
    ...plan,
    key: { source: "purple_pages" as const, externalId: "null-revision" },
    revision: undefined,
  };
  accept(nullPlan);
  plans.link(owner, povId, nullPlan.key.externalId, {
    ...input,
    expectedRevision: null,
  });
  db.exec(
    "CREATE TRIGGER reject_criterion BEFORE INSERT ON success_criteria BEGIN SELECT RAISE(ABORT, 'injected_criterion_failure'); END",
  );
  const hash = plans.view(owner, povId).workspaceRevision;
  assert.throws(
    () =>
      plans.apply(owner, povId, nullPlan.key.externalId, {
        ...input,
        expectedRevision: null,
        expectedWorkspaceRevision: hash,
      }),
    /injected_criterion_failure/,
  );
  assert.equal(store.find(povId)?.scope, null);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM plan_applications").get()?.n,
    0,
  );
  db.exec("DROP TRIGGER reject_criterion");
  plans.apply(owner, povId, nullPlan.key.externalId, {
    ...input,
    expectedRevision: null,
    expectedWorkspaceRevision: hash,
  });
  plans.link(owner, povId, plan.key.externalId, input);
  assert.deepEqual(
    plans.apply(owner, povId, plan.key.externalId, {
      ...input,
      expectedWorkspaceRevision: plans.view(owner, povId).workspaceRevision,
    }),
    { status: "applied" },
  );
  assert.equal(store.criteria(povId)[0]?.source?.planId, plan.key.externalId);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM plan_applications").get()?.n,
    2,
  );
});
test("changed content at null or unchanged revision applies; identical replay preserves manual edits", async (t) => {
  for (const revision of [undefined, "r1"]) {
    const { db, plans, povId, plan, accept, input, store } = await setup();
    t.after(() => db.close());
    const original = { ...plan, revision };
    accept(original);
    const select = { ...input, expectedRevision: revision ?? null };
    plans.link(owner, povId, plan.key.externalId, select);
    const apply = () =>
      plans.apply(owner, povId, plan.key.externalId, {
        ...select,
        expectedWorkspaceRevision: plans.view(owner, povId).workspaceRevision,
      });
    assert.equal(apply().status, "applied");
    accept({ ...original, scope: "Updated scope at same revision" });
    assert.equal(apply().status, "applied");
    assert.equal(store.find(povId)?.scope, "Updated scope at same revision");
    db.prepare("UPDATE povs SET scope='Manual scope' WHERE id=?").run(povId);
    assert.equal(apply().status, "unchanged");
    assert.equal(store.find(povId)?.scope, "Manual scope");
    assert.equal(
      db.prepare("SELECT COUNT(*) AS n FROM plan_applications").get()?.n,
      2,
    );
  }
});

test("imported whitespace normalizes like manual saves and reordered criteria keep their own provenance", async (t) => {
  const { db, plans, povId, plan, accept, input, store, registry } =
    await setup();
  t.after(() => db.close());
  accept({
    ...plan,
    scope: "  Scope  ",
    criteria: [
      { sourceId: "a", text: "  First  ", target: "  90%  ", mandatory: true },
      { sourceId: "b", text: " Second ", target: " 95% " },
      { sourceId: "c", text: " Third " },
    ],
  });
  plans.link(owner, povId, plan.key.externalId, input);
  plans.apply(owner, povId, plan.key.externalId, {
    ...input,
    expectedWorkspaceRevision: plans.view(owner, povId).workspaceRevision,
  });
  const detail = registry.detail(owner, povId);
  assert.equal(detail.scope, "Scope");
  assert.equal(detail.criteria[0].text, "First");
  registry.editExecution(owner, povId, {
    name: detail.row.name,
    lifecycle: "planned",
    plannedStartOn: detail.execution.plannedStartOn,
    actualStartOn: null,
    targetCompletionOn: detail.execution.targetCompletionOn,
    scope: detail.scope,
    nextSteps: null,
    risks: null,
    productIds: ["moveworks"],
    criteria: detail.criteria.map(
      ({ text, target, mandatory, result, evidence }) => ({
        text,
        target,
        mandatory,
        result,
        evidence,
      }),
    ),
  });
  assert.equal(store.criteria(povId)[0]?.source?.criterionId, "a");
  accept({ ...plan, revision: "r2", scope: "Next scope" });
  assert.equal(
    plans.apply(owner, povId, plan.key.externalId, {
      ...input,
      expectedRevision: "r2",
      expectedWorkspaceRevision: plans.view(owner, povId).workspaceRevision,
    }).status,
    "applied",
  );
  accept({
    ...plan,
    revision: "r3",
    criteria: [
      { sourceId: "a", text: "First" },
      { sourceId: "b", text: "Second" },
      { sourceId: "c", text: "Third" },
    ],
  });
  plans.apply(owner, povId, plan.key.externalId, {
    ...input,
    expectedRevision: "r3",
    expectedWorkspaceRevision: plans.view(owner, povId).workspaceRevision,
  });
  const updated = registry.detail(owner, povId);
  registry.editExecution(owner, povId, {
    name: updated.row.name,
    lifecycle: "planned",
    plannedStartOn: updated.execution.plannedStartOn,
    actualStartOn: null,
    targetCompletionOn: updated.execution.targetCompletionOn,
    scope: updated.scope,
    nextSteps: null,
    risks: null,
    productIds: ["moveworks"],
    criteria: [updated.criteria[2], updated.criteria[1]].map(
      ({ text, target, mandatory, result, evidence }) => ({
        text,
        target,
        mandatory,
        result,
        evidence,
      }),
    ),
  });
  assert.deepEqual(
    store.criteria(povId).map((c) => c.source?.criterionId),
    ["c", "b"],
  );
});

async function setup() {
  const db = openDatabase(":memory:");
  await initializeSourceWorkspace(db);
  const store = registryStore(db);
  const registry = createRegistry(store, {
    now: () => at,
    nextPovId: () => "selected-pov",
  });
  registry.register(owner, {
    opportunityId: FIXTURE_KEYS.opportunities.planned,
    name: "Lantern — Dispatch Helpdesk",
    type: "traditional",
  });
  registry.assign(admin, "selected-pov", owner.id);
  const names = store.find("selected-pov");
  assert.ok(names);
  const plan: PurplePlan = {
    kind: "plan",
    key: { source: "purple_pages", externalId: "selected-plan" },
    provenance: "fixture",
    revision: "r1",
    relationship: {
      accountName: names.accountName,
      opportunityName: names.opportunityName,
    },
    title: "Routing evaluation",
    scope: "Evaluate helpdesk routing.",
    criteria: [
      {
        sourceId: "criterion-a",
        text: "Route helpdesk requests",
        target: "9 of 10",
        mandatory: true,
      },
    ],
  };
  const accept = (record: PurplePlan) =>
    writeTransaction(db, () =>
      sourceReconciliation(db, admin.id, at).accept([record]),
    );
  accept(plan);
  const plans = createPlanWorkspaces(db, () => at);
  const input = {
    expectedRevision: "r1",
    reason: "Select intended CRM evaluation",
  };
  return {
    db,
    registry,
    store,
    plans,
    plan,
    accept,
    input,
    povId: "selected-pov",
  };
}

test("explicit name-pair plan selection imports provenance without merging or changing source facts", async (t) => {
  const s = await setup();
  t.after(() => s.db.close());
  const { db, plans, povId, input, store, accept, plan } = s;
  const sourceBefore = JSON.stringify(
    db
      .prepare(
        "SELECT * FROM source_records ORDER BY source_system, external_id",
      )
      .all(),
  );
  const crmBefore = JSON.stringify(
    db.prepare("SELECT * FROM opportunities ORDER BY id").all(),
  );
  assert.equal(
    db
      .prepare(
        "SELECT pov_id FROM plan_links WHERE external_id='selected-plan'",
      )
      .get()?.pov_id,
    null,
  );
  assert.equal(
    plans
      .view(owner, povId)
      .availablePlans.find((p) => p.id === plan.key.externalId)?.linked,
    false,
  );
  assert.deepEqual(plans.link(owner, povId, plan.key.externalId, input), {
    status: "linked",
  });
  const linkEvents = db
    .prepare("SELECT COUNT(*) AS n FROM activity_events")
    .get()?.n;
  plans.link(owner, povId, plan.key.externalId, input);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM activity_events").get()?.n,
    linkEvents,
  );
  assert.equal(store.find(povId)?.scope, null);
  assert.deepEqual(
    plans.apply(owner, povId, plan.key.externalId, {
      ...input,
      expectedWorkspaceRevision: plans.view(owner, povId).workspaceRevision,
    }),
    { status: "applied" },
  );
  assert.equal(store.find(povId)?.scope, plan.scope);
  assert.deepEqual(store.criteria(povId)[0]?.source, {
    planId: plan.key.externalId,
    revision: "r1",
    criterionId: "criterion-a",
    position: 0,
  });
  assert.equal(
    JSON.stringify(
      db
        .prepare(
          "SELECT * FROM source_records ORDER BY source_system, external_id",
        )
        .all(),
    ),
    sourceBefore,
  );
  assert.equal(
    JSON.stringify(db.prepare("SELECT * FROM opportunities ORDER BY id").all()),
    crmBefore,
  );
  const second = {
    ...plan,
    key: { source: "purple_pages" as const, externalId: "second-plan" },
    scope: "Separate plan scope",
  };
  accept(second);
  plans.link(manager, povId, second.key.externalId, input);
  assert.equal(
    db
      .prepare("SELECT COUNT(*) AS n FROM plan_links WHERE pov_id = ?")
      .get(povId)?.n,
    2,
  );
  assert.equal(store.find(povId)?.scope, plan.scope);
  const audit = store.activity(povId).find((e) => e.kind === "plan_applied");
  assert.equal(audit?.actorId, owner.id);
  assert.equal(audit?.sourceKey?.externalId, plan.key.externalId);
});

test("initial and subsequent manual content survives apply and replay; stale source and workspace are rejected", async (t) => {
  const { db, plans, povId, input, plan, accept, store } = await setup();
  t.after(() => db.close());
  plans.link(owner, povId, plan.key.externalId, input);
  const firstHash = plans.view(owner, povId).workspaceRevision;
  db.prepare("UPDATE povs SET scope='Manual scope' WHERE id=?").run(povId);
  assert.throws(
    () =>
      plans.apply(owner, povId, plan.key.externalId, {
        ...input,
        expectedWorkspaceRevision: firstHash,
      }),
    denied("workspace_revision_changed"),
  );
  assert.throws(
    () =>
      plans.apply(owner, povId, plan.key.externalId, {
        ...input,
        expectedWorkspaceRevision: plans.view(owner, povId).workspaceRevision,
      }),
    denied("manual_plan_content_conflict"),
  );
  assert.equal(store.find(povId)?.scope, "Manual scope");
  db.prepare("UPDATE povs SET scope=NULL WHERE id=?").run(povId);
  plans.apply(owner, povId, plan.key.externalId, {
    ...input,
    expectedWorkspaceRevision: firstHash,
  });
  db.prepare(
    "UPDATE success_criteria SET result='Manual measured result' WHERE pov_id=?",
  ).run(povId);
  assert.deepEqual(
    plans.apply(owner, povId, plan.key.externalId, {
      ...input,
      expectedWorkspaceRevision: firstHash,
    }),
    { status: "unchanged" },
  );
  assert.equal(store.criteria(povId)[0]?.result, "Manual measured result");
  accept({ ...plan, revision: "r2", scope: "Revised provider scope" });
  assert.throws(
    () =>
      plans.apply(owner, povId, plan.key.externalId, {
        ...input,
        expectedWorkspaceRevision: firstHash,
      }),
    denied("plan_revision_changed"),
  );
  assert.throws(
    () =>
      plans.apply(owner, povId, plan.key.externalId, {
        expectedRevision: "r2",
        reason: input.reason,
        expectedWorkspaceRevision: plans.view(owner, povId).workspaceRevision,
      }),
    denied("manual_plan_content_conflict"),
  );
  assert.equal(store.find(povId)?.scope, plan.scope);
});

test("same-opportunity, canonical, conflicting, ambiguity, closed and actor guards hold transactionally", async (t) => {
  const { db, plans, povId, input, plan, accept, registry } = await setup();
  t.after(() => db.close());
  assert.throws(
    () => plans.link(collaborator, povId, plan.key.externalId, input),
    denied("pov_not_found"),
  );
  registry.contributor(admin, povId, collaborator.id, "collaborator");
  assert.throws(
    () => plans.link(collaborator, povId, plan.key.externalId, input),
    denied("pov_not_found"),
  );
  plans.link(manager, povId, plan.key.externalId, input);
  assert.throws(
    () =>
      plans.apply(manager, povId, plan.key.externalId, {
        ...input,
        expectedWorkspaceRevision: plans.view(manager, povId).workspaceRevision,
      }),
    denied("execution_forbidden"),
  );
  assert.throws(
    () =>
      plans.apply(admin, povId, plan.key.externalId, {
        ...input,
        expectedWorkspaceRevision: plans.view(admin, povId).workspaceRevision,
      }),
    denied("execution_forbidden"),
  );
  assert.throws(
    () =>
      plans.link(manager, FIXTURE_KEYS.plannedPov, plan.key.externalId, input),
    denied("incompatible_plan_target"),
  );
  const canonical = {
    ...plan,
    key: { source: "purple_pages" as const, externalId: "canonical-plan" },
    canonicalPovId: "elsewhere",
  };
  accept(canonical);
  const other = db
    .prepare(
      "SELECT a.name AS accountName, o.name AS opportunityName FROM opportunities o JOIN accounts a ON a.id=o.account_id WHERE o.id=?",
    )
    .get(FIXTURE_KEYS.opportunities.won);
  assert.ok(other);
  const wrongOpportunity = {
    ...plan,
    key: {
      source: "purple_pages" as const,
      externalId: "wrong-opportunity-plan",
    },
    relationship: {
      accountName: String(other.accountName),
      opportunityName: String(other.opportunityName),
    },
  };
  accept(wrongOpportunity);
  assert.throws(
    () => plans.link(owner, povId, wrongOpportunity.key.externalId, input),
    denied("incompatible_plan_target"),
  );
  assert.throws(
    () => plans.link(owner, povId, canonical.key.externalId, input),
    denied("incompatible_plan_target"),
  );
  db.prepare(
    "INSERT INTO opportunities(id, account_id, name) SELECT 'duplicate-opp', account_id, name FROM opportunities WHERE id=?",
  ).run(FIXTURE_KEYS.opportunities.planned);
  assert.throws(
    () => plans.link(owner, povId, plan.key.externalId, input),
    denied("incompatible_plan_target"),
  );
  db.prepare("DELETE FROM opportunities WHERE id='duplicate-opp'").run();
  db.prepare(
    "INSERT INTO reconciliation_issues(id, issue_key, kind, source_system, external_id, details, first_seen_at, last_seen_at) VALUES ('blocked', 'blocked', 'conflicting', 'purple_pages', ?, 'conflicting revision', ?, ?)",
  ).run(plan.key.externalId, at, at);
  assert.throws(
    () => plans.link(owner, povId, plan.key.externalId, input),
    denied("incompatible_plan_target"),
  );
  db.prepare(
    "UPDATE reconciliation_issues SET status='resolved' WHERE id='blocked'",
  ).run();
  registry.close(owner, povId, {
    outcome: "cancelled",
    completedOn: "2026-12-20",
    rationale: "Evaluation cancelled",
    evidence: null,
  });
  assert.throws(
    () => plans.link(owner, povId, plan.key.externalId, input),
    denied("source_resolution_denied"),
  );
  assert.throws(
    () =>
      plans.apply(owner, povId, plan.key.externalId, {
        ...input,
        expectedWorkspaceRevision: plans.view(owner, povId).workspaceRevision,
      }),
    denied("execution_forbidden"),
  );
});

test("plan HTTP routes validate revisions and expose only existing scoped source views", async (t) => {
  const { db, povId, plan, input } = await setup();
  t.after(() => db.close());
  const integrations = createWorkspaceSources(
    db,
    { sourceMode: "offline" },
    { now: () => at },
  );
  const app = express();
  app.use(
    "/api",
    sourcesRouter(integrations, () => owner),
  );
  const errors: ErrorRequestHandler = (error, _req, res, _next) =>
    res
      .status(error instanceof WorkspaceError ? error.status : 500)
      .json({ error: error.code });
  app.use(errors);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const url = `http://127.0.0.1:${addr.port}/api/povs/${povId}`;
  const post = (action: string, body: object) =>
    fetch(`${url}/plans/${plan.key.externalId}/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  assert.equal(
    (await post("link", { reason: "Missing revision" })).status,
    400,
  );
  assert.equal((await post("link", input)).status, 200);
  const view = await (await fetch(`${url}/sources`)).json();
  assert.equal(view.canApplyPlan, true);
  assert.equal(view.availablePlans[0].linked, true);
  assert.equal(
    (
      await post("apply", {
        ...input,
        expectedWorkspaceRevision: view.workspaceRevision,
      })
    ).status,
    200,
  );
  assert.equal(
    (await post("apply", { ...input, expectedWorkspaceRevision: "invalid" }))
      .status,
    400,
  );
});

test("schema5 index upgrade preserves applied snapshots and audit rows while allowing same-revision content", async (t) => {
  const { db, plans, povId, plan, input, accept } = await setup();
  t.after(() => db.close());
  plans.link(owner, povId, plan.key.externalId, input);
  const apply = () =>
    plans.apply(owner, povId, plan.key.externalId, {
      ...input,
      expectedWorkspaceRevision: plans.view(owner, povId).workspaceRevision,
    });
  apply();
  db.exec(
    "DROP INDEX plan_application_history; CREATE UNIQUE INDEX plan_application_content ON plan_applications(pov_id,external_id,json_array(revision,scope,criteria_json)); PRAGMA user_version=4",
  );
  const before = JSON.stringify({
    applications: db.prepare("SELECT * FROM plan_applications").all(),
    history: db.prepare("SELECT * FROM activity_events ORDER BY id").all(),
  });
  writeTransaction(db, () => migrateDatabase(db));
  assert.equal(
    JSON.stringify({
      applications: db.prepare("SELECT * FROM plan_applications").all(),
      history: db.prepare("SELECT * FROM activity_events ORDER BY id").all(),
    }),
    before,
  );
  accept({ ...plan, scope: "Same revision after schema upgrade" });
  assert.equal(apply().status, "applied");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("content and plan cycles apply the current selection at null or unchanged revision", async (t) => {
  for (const revision of [undefined, "r1"]) {
    const { db, plans, povId, plan, accept, input, store } = await setup();
    t.after(() => db.close());
    const select = { ...input, expectedRevision: revision ?? null };
    const original = { ...plan, revision };
    accept(original);
    plans.link(owner, povId, plan.key.externalId, select);
    const apply = (id = plan.key.externalId) =>
      plans.apply(owner, povId, id, {
        ...select,
        expectedWorkspaceRevision: plans.view(owner, povId).workspaceRevision,
      });
    assert.equal(apply().status, "applied");
    accept({ ...original, scope: "Y" });
    assert.equal(apply().status, "applied");
    accept(original);
    assert.equal(apply().status, "applied");
    assert.equal(store.find(povId)?.scope, original.scope);
    const other = {
      ...original,
      key: { source: "purple_pages" as const, externalId: "cycle-other-plan" },
    };
    accept(other);
    plans.link(owner, povId, other.key.externalId, select);
    assert.equal(apply(other.key.externalId).status, "applied");
    assert.equal(apply().status, "applied");
    assert.equal(
      db.prepare("SELECT COUNT(*) AS n FROM plan_applications").get()?.n,
      5,
    );
    db.prepare("UPDATE povs SET scope='Manual cycle scope' WHERE id=?").run(
      povId,
    );
    assert.equal(apply().status, "unchanged");
    accept({ ...original, scope: "Y" });
    assert.throws(() => apply(), denied("manual_plan_content_conflict"));
    assert.equal(store.find(povId)?.scope, "Manual cycle scope");
  }
});
