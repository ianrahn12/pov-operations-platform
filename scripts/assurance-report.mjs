import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const ids = [
  "reconciliation",
  "scope",
  "reporting",
  "attribution",
  "notifications",
];
const statuses = ["supported", "finding", "insufficient evidence"];
const citationPattern =
  /^((?:src\/(?:[a-z-]+\/)+|test\/)[a-z-]+(?:\.test)?\.ts):([1-9][0-9]{0,5})$/;
const advisory =
  "Advisory only. Deterministic tests remain the correctness gate.";
const canaryResults = {
  finding: "caught. `attribution` was reported as a finding.",
  "insufficient evidence":
    "not caught. `attribution` was reported as insufficient evidence, so the broken rule was neither confirmed nor flagged.",
  supported:
    "missed. `attribution` was reported as supported although its closure-credit rule is broken in the reviewed copy.",
};

export function reportCases(raw, isCitationInSnapshot) {
  try {
    const run = JSON.parse(raw);
    if (
      run.type !== "result" ||
      run.subtype !== "success" ||
      run.is_error !== false ||
      typeof run.result !== "string"
    )
      return null;
    const { cases } = JSON.parse(run.result);
    if (!Array.isArray(cases) || cases.length !== ids.length) return null;
    return ids.map((id, i) => {
      const { id: actual, status, citations } = cases[i];
      if (
        actual !== id ||
        !statuses.includes(status) ||
        !Array.isArray(citations) ||
        citations.length > 3 ||
        (status !== "insufficient evidence" && citations.length === 0) ||
        !citations.every((citation) => {
          if (typeof citation !== "string") return false;
          const match = citationPattern.exec(citation);
          return (
            match &&
            match[0] === citation &&
            isCitationInSnapshot(match[1], Number(match[2]))
          );
        })
      )
        throw new Error("Invalid case");
      return { id, status, citations };
    });
  } catch {
    return null;
  }
}

export function runMetadata(env) {
  const canary = env.ASSURANCE_CANARY ?? "false";
  const metadata = {
    event: env.GITHUB_EVENT_NAME,
    sha: env.GITHUB_SHA,
    tests: env.PASSED_TESTS,
    version: env.ASSURANCE_CLI_VERSION,
    exit: env.ASSURANCE_DROID_EXIT,
    canary: canary === "true",
  };
  if (
    !["push", "workflow_dispatch"].includes(metadata.event) ||
    !/^[a-f0-9]{40}$/.test(metadata.sha ?? "") ||
    !/^[1-9][0-9]*$/.test(metadata.tests ?? "") ||
    !/^[0-9]+\.[0-9]+\.[0-9]+$/.test(metadata.version ?? "") ||
    !/^[0-9]{1,3}$/.test(metadata.exit ?? "") ||
    !["true", "false"].includes(canary) ||
    (metadata.canary && metadata.event !== "workflow_dispatch")
  )
    throw new Error("Invalid assurance run metadata");
  return metadata;
}

function table(cases) {
  return [
    "| Case | Advisory status | Evidence |",
    "| --- | --- | --- |",
    ...cases.map(
      ({ id, status, citations }) =>
        `| ${id} | ${status} | ${citations.map((item) => `\`${item}\``).join(", ") || "None"} |`,
    ),
  ].join("\n");
}

// A broken-rule run reviews a deliberately broken copy, so it never yields a pull request comment.
export function assuranceOutcome({ canary, exit, cases }) {
  const heading = "### Business Logic Assurance";
  if (exit !== "0")
    return {
      summary: "No advisory findings: Droid did not complete successfully.",
      comment: canary
        ? null
        : `${heading}\n\nDroid did not complete successfully (exit ${exit}). No advisory result.`,
      failed: false,
    };
  if (!cases)
    return {
      summary:
        "Droid completed, but the advisory result lacked valid scoped evidence.",
      comment: canary
        ? null
        : `${heading}\n\nReport rejected: Droid completed, but the result lacked valid scoped evidence, so no advisory result is published.`,
      failed: true,
    };
  const { status } = cases.find(({ id }) => id === "attribution");
  return {
    summary: [
      table(cases),
      ...(canary ? [`Broken-rule result: ${canaryResults[status]}`] : []),
      advisory,
    ].join("\n\n"),
    comment: canary ? null : [heading, table(cases), advisory].join("\n\n"),
    failed: canary && status === "supported",
  };
}

function main() {
  const env = process.env;
  const { event, sha, tests, version, exit, canary } = runMetadata(env);
  console.log(
    canary
      ? "## Business Logic Assurance: broken-rule test"
      : "## Business Logic Assurance",
  );
  console.log(`\nProtected main ${event}, commit \`${sha}\``);
  if (canary)
    console.log(
      "\nDroid reviewed a copy of this commit with `scripts/assurance-canary.patch` applied: closed POVs credit the POV's current team and prime SE instead of those captured at closure. The tests ran on the unmodified commit. A correct review must not mark `attribution` as supported.",
    );
  console.log(
    `\nOffline/mocked tests passed: ${tests}. Droid ${version} exit: ${exit}.`,
  );

  let cases = null;
  if (exit === "0") {
    const result = join(env.ASSURANCE_HOME, "result.json");
    cases =
      statSync(result).size <= 32_768
        ? reportCases(readFileSync(result, "utf8"), (path, line) => {
            const lines = readFileSync(
              join(env.ASSURANCE_EVIDENCE, path),
              "utf8",
            )
              .trimEnd()
              .split("\n");
            return line <= lines.length;
          })
        : null;
  }
  const { summary, comment, failed } = assuranceOutcome({
    canary,
    exit,
    cases,
  });
  console.log(`\n${summary}`);
  if (comment && env.GITHUB_OUTPUT) {
    const delimiter = `EOF_${randomUUID()}`;
    appendFileSync(
      env.GITHUB_OUTPUT,
      `comment<<${delimiter}\n${comment}\n${delimiter}\n`,
    );
  }
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
