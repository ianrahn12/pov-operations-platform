import assert from "node:assert/strict";
import test from "node:test";
import {
  assuranceOutcome,
  reportCases,
  runMetadata,
} from "./assurance-report.mjs";

const cases = [
  "reconciliation",
  "scope",
  "reporting",
  "attribution",
  "notifications",
].map((id) => ({
  id,
  status: "supported",
  citations: ["test/reporting.test.ts:291"],
}));

const encode = (rows, fields = {}) =>
  JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    result: JSON.stringify({ cases: rows }),
    ...fields,
  });
const inSnapshot = (path, line) =>
  path === "test/reporting.test.ts" && line === 291;

test("preserves advisory findings and uncertainty without adding free text", () => {
  const rows = structuredClone(cases);
  rows[0].status = "finding";
  rows[1] = { id: "scope", status: "insufficient evidence", citations: [] };
  const input = rows.map((row) => ({ ...row, privateNote: "do not return" }));
  assert.deepEqual(reportCases(encode(input), inSnapshot), rows);
});

test("rejects a failed run, malformed result, or unsupported claim", () => {
  assert.equal(
    reportCases(encode(cases, { is_error: true }), inSnapshot),
    null,
  );
  assert.equal(reportCases("not json", inSnapshot), null);
  assert.equal(reportCases(encode(cases.slice(1)), inSnapshot), null);
  const rows = structuredClone(cases);
  rows[0].citations = [];
  assert.equal(reportCases(encode(rows), inSnapshot), null);
});

test("rejects paths and lines outside the reviewed evidence", () => {
  for (const citation of [
    "../.env:1",
    "test/../private.ts:2",
    "test/reporting.test.ts:292",
    "test/hidden.test.ts:291",
    "test/reporting.test.ts:291\n",
    "test/reporting.test.ts:291\n::warning::untrusted",
  ]) {
    const rows = structuredClone(cases);
    rows[0].citations = [citation];
    assert.equal(reportCases(encode(rows), inSnapshot), null);
  }
});

const withAttribution = (status) =>
  cases.map((row) => (row.id === "attribution" ? { ...row, status } : row));

test("labels broken-rule runs and fails one only when attribution is supported", () => {
  for (const [status, result, failed] of [
    ["finding", "caught", false],
    ["insufficient evidence", "not caught", false],
    ["supported", "missed", true],
  ]) {
    const outcome = assuranceOutcome({
      canary: true,
      exit: "0",
      cases: withAttribution(status),
    });
    assert.equal(outcome.failed, failed);
    assert.ok(outcome.summary.includes(`Broken-rule result: ${result}.`));
  }
});

test("broken-rule runs never produce a pull request comment", () => {
  for (const [exit, rows] of [
    ["0", cases],
    ["0", null],
    ["1", null],
  ])
    assert.equal(
      assuranceOutcome({ canary: true, exit, cases: rows }).comment,
      null,
    );
});

test("comments carry only the checked table or the reason there is none", () => {
  const passed = assuranceOutcome({ canary: false, exit: "0", cases });
  assert.equal(passed.failed, false);
  assert.ok(
    passed.comment.includes(
      "| attribution | supported | `test/reporting.test.ts:291` |",
    ),
  );
  assert.ok(!passed.comment.includes("Broken-rule"));
  const rejected = assuranceOutcome({ canary: false, exit: "0", cases: null });
  assert.equal(rejected.failed, true);
  assert.match(rejected.comment, /Report rejected/);
  assert.match(
    assuranceOutcome({ canary: false, exit: "1", cases: null }).comment,
    /did not complete successfully \(exit 1\)/,
  );
});

test("allows a broken-rule run only from a manual trigger", () => {
  const env = {
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_SHA: "a".repeat(40),
    PASSED_TESTS: "119",
    ASSURANCE_CLI_VERSION: "0.1.2",
    ASSURANCE_DROID_EXIT: "0",
  };
  assert.equal(runMetadata(env).canary, false);
  assert.equal(runMetadata({ ...env, ASSURANCE_CANARY: "true" }).canary, true);
  assert.throws(() =>
    runMetadata({
      ...env,
      GITHUB_EVENT_NAME: "push",
      ASSURANCE_CANARY: "true",
    }),
  );
  assert.throws(() => runMetadata({ ...env, ASSURANCE_CANARY: "yes" }));
});
