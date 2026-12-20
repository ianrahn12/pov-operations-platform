import assert from "node:assert/strict";
import test from "node:test";
import { reportCases } from "./assurance-report.mjs";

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
