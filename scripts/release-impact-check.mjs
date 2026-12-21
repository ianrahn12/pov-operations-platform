import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";

const maxReportBytes = 65_536;
const maxFiles = 10;
const summaryHeading = "## Release impact assessment";
const commentHeading = "### Release Impact";

// Reads `git diff --name-status -z`. A rename or copy lists both paths, and both count as changed.
export function changedFiles(raw) {
  const fields = raw.split("\0");
  if (fields.pop() !== "") throw new Error("Unterminated changed-file list");
  const files = new Set();
  for (let i = 0; i < fields.length; ) {
    const kind = /^([ACDMRTUXB])[0-9]*$/.exec(fields[i++])?.[1];
    const count = kind && "RC".includes(kind) ? 2 : 1;
    if (!kind || i + count > fields.length)
      throw new Error("Malformed changed-file list");
    for (const path of fields.slice(i, i + count)) files.add(path);
    i += count;
  }
  return files;
}

export function checkReport(report, changed) {
  const lines = report.replace(/^\uFEFF/, "").split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() !== "");
  if (start === -1) return { reason: "The report is empty." };
  const risk = /^RISK: (ROUTINE|MATERIAL)$/.exec(lines[start].trim())?.[1];
  if (!risk)
    return {
      reason: "The first line is not `RISK: ROUTINE` or `RISK: MATERIAL`.",
    };
  const listed = /^FILES: (.+)$/.exec(lines[start + 1]?.trim() ?? "")?.[1];
  if (!listed)
    return {
      reason: "The second line is not `FILES:` followed by changed files.",
    };
  const files = [
    ...new Set(
      listed.split(",").map((file) => file.trim().replace(/^`([^`]+)`$/, "$1")),
    ),
  ];
  if (files.length > maxFiles || files.includes(""))
    return { reason: `The \`FILES:\` line must list 1 to ${maxFiles} files.` };
  const unchanged = files.filter((file) => !changed.has(file)).length;
  if (unchanged)
    return {
      reason: `${unchanged} of ${files.length} listed files did not change in this merge.`,
    };
  return { risk, files };
}

// The comment carries only fields this script verified; the full report stays in the run summary.
export function releaseImpactOutcome({ outcome, report, changed }) {
  if (outcome !== "success")
    return {
      summary: `${summaryHeading}\n\nAssessment did not complete. No impact report is available.`,
      comment: `${commentHeading}\n\nThe assessment did not complete. No report is available.`,
      failed: false,
    };
  const checked =
    report === null
      ? { reason: `The report is larger than ${maxReportBytes / 1024} KB.` }
      : checkReport(report, changed);
  if (!checked.risk)
    return {
      summary: [
        summaryHeading,
        `Report rejected: ${checked.reason}`,
        ...(report ? ["The unchecked report follows.", report] : []),
      ].join("\n\n"),
      comment: `${commentHeading}: report rejected\n\n${checked.reason}`,
      failed: true,
    };
  return {
    summary: [
      summaryHeading,
      `Checked: rating ${checked.risk}, and every listed file changed in this merge. The rest of the report is unchecked advisory text.`,
      report,
    ].join("\n\n"),
    comment: [
      `${commentHeading}: ${checked.risk}`,
      `Files named in the report: ${checked.files.map((file) => `\`${file}\``).join(", ")}`,
      "Checked: the rating is valid and every listed file changed in this merge. Advisory only; the full report is in the run summary.",
    ].join("\n\n"),
    failed: false,
  };
}

function main() {
  const [reportPath, filesPath] = process.argv.slice(2);
  const outcome = process.env.DROID_OUTCOME;
  const result =
    outcome === "success"
      ? releaseImpactOutcome({
          outcome,
          report:
            statSync(reportPath).size <= maxReportBytes
              ? readFileSync(reportPath, "utf8")
              : null,
          changed: changedFiles(readFileSync(filesPath, "utf8")),
        })
      : releaseImpactOutcome({ outcome });
  console.log(result.summary);
  if (process.env.GITHUB_OUTPUT) {
    const delimiter = `EOF_${randomUUID()}`;
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `comment<<${delimiter}\n${result.comment}\n${delimiter}\n`,
    );
  }
  if (result.failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
