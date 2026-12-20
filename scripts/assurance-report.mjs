import { readFileSync, statSync } from "node:fs";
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

function main() {
  const env = process.env;
  const {
    GITHUB_EVENT_NAME: event,
    GITHUB_SHA: sha,
    PASSED_TESTS: tests,
  } = env;
  const version = env.ASSURANCE_CLI_VERSION;
  const exit = env.ASSURANCE_DROID_EXIT;
  if (
    !["push", "workflow_dispatch"].includes(event) ||
    !/^[a-f0-9]{40}$/.test(sha ?? "") ||
    !/^[1-9][0-9]*$/.test(tests ?? "") ||
    !/^[0-9]+\.[0-9]+\.[0-9]+$/.test(version ?? "") ||
    !/^[0-9]{1,3}$/.test(exit ?? "")
  )
    throw new Error("Invalid assurance run metadata");
  console.log("## Business Logic Assurance");
  console.log(`\nProtected main ${event}, commit \`${sha}\``);
  console.log(
    `\nOffline/mocked tests passed: ${tests}. Droid ${version} exit: ${exit}.`,
  );

  if (exit !== "0") {
    console.log("\nNo advisory findings: Droid did not complete successfully.");
    return;
  }

  const result = join(env.ASSURANCE_HOME, "result.json");
  const cases =
    statSync(result).size <= 32_768
      ? reportCases(readFileSync(result, "utf8"), (path, line) => {
          const lines = readFileSync(join(env.ASSURANCE_EVIDENCE, path), "utf8")
            .trimEnd()
            .split("\n");
          return line <= lines.length;
        })
      : null;
  if (!cases) {
    console.log(
      "\nDroid completed, but the advisory result lacked valid scoped evidence.",
    );
    process.exitCode = 1;
    return;
  }
  console.log("\n| Case | Advisory status | Evidence |\n| --- | --- | --- |");
  for (const { id, status, citations } of cases) {
    console.log(
      `| ${id} | ${status} | ${citations.map((item) => `\`${item}\``).join(", ") || "None"} |`,
    );
  }
  console.log(
    "\nAdvisory only. Deterministic tests remain the correctness gate.",
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
