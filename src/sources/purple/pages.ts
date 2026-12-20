import type { PurplePlan, SourceAdapter } from "../../contracts/sources.ts";
import {
  createPurpleReader,
  jsonObject,
  type PurpleFetch,
  type PurpleReadConfig,
  PurpleReadError,
  type PurpleRow,
} from "./transport.ts";
import { nonblank, optional, utcRevision } from "./validation.ts";

const libraryTitle = "POV Operations | Synthetic plan library";
const overviewHeading = "engagement overview";
const scopeHeading = "technical scope";
const criteriaHeading = "technical success criteria";
type Criterion = NonNullable<PurplePlan["criteria"]>[number];

function readSections(content: unknown) {
  if (!Array.isArray(content)) throw new PurpleReadError("invalid_response");
  const sections = new Map<string, string[]>();
  const sectionNames = new Set([
    overviewHeading,
    scopeHeading,
    criteriaHeading,
  ]);
  let lines: string[] | undefined;
  for (const item of content) {
    const block = jsonObject(item);
    if (!block || typeof block.type !== "string") {
      throw new PurpleReadError("invalid_response");
    }
    if (
      block.type !== "heading" &&
      block.type !== "paragraph" &&
      block.type !== "bulletListItem"
    ) {
      continue;
    }
    if (!Array.isArray(block.content)) {
      throw new PurpleReadError("invalid_response");
    }
    const text = block.content
      .map((piece) => {
        const rich = jsonObject(piece);
        if (typeof rich?.text !== "string") {
          throw new PurpleReadError("invalid_response");
        }
        return rich.text;
      })
      .join("");
    if (!nonblank(text)) continue;
    if (block.type === "heading") {
      const heading = text
        .trim()
        .replace(/^\d+(?:[.)]\s+|\s+-\s+)/, "")
        .toLowerCase();
      lines = undefined;
      if (!sectionNames.has(heading)) continue;
      if (sections.has(heading)) throw new PurpleReadError("invalid_response");
      lines = [];
      sections.set(heading, lines);
    } else {
      lines?.push(text);
    }
  }
  return sections;
}

function labeled(lines: string[], label: string) {
  const prefix = `${label}: `;
  const values = lines.filter((line) => line.startsWith(prefix));
  return values.length === 1
    ? nonblank(values[0].slice(prefix.length))
    : undefined;
}

function criterionRow(line: string): Criterion | undefined {
  const prefix = "Acceptance criterion: ";
  if (!line.startsWith(prefix)) return;
  const [description, ...fields] = line
    .slice(prefix.length)
    .split(/ \| (Target|Mandatory|Documented result|Evidence notes): /);
  const text = nonblank(description);
  if (text === undefined) throw new PurpleReadError("invalid_response");
  const labels = new Map<string, string>();
  for (let i = 0; i < fields.length; i += 2) {
    const label = fields[i];
    if (labels.has(label)) throw new PurpleReadError("invalid_response");
    labels.set(label, fields[i + 1]);
  }
  const mandatoryText = labels.get("Mandatory");
  const mandatory =
    mandatoryText === "Yes" || mandatoryText === "Yes, security gate"
      ? true
      : mandatoryText === "No"
        ? false
        : undefined;
  return {
    text,
    ...optional("target", nonblank(labels.get("Target"))),
    ...optional("mandatory", mandatory),
    ...optional("result", nonblank(labels.get("Documented result"))),
    ...optional("evidence", nonblank(labels.get("Evidence notes"))),
  };
}

function readPlan(
  row: PurpleRow,
  title: string,
  knownPlanChild: boolean,
): PurplePlan | undefined {
  const sections = readSections(row.content);
  const overview = sections.get(overviewHeading);
  if (!overview) {
    if (knownPlanChild) throw new PurpleReadError("invalid_response");
    return;
  }
  const scope = sections.get(scopeHeading)?.join("\n");
  const criterionLines = sections.get(criteriaHeading);
  const criteria = criterionLines?.flatMap((line) => {
    const row = criterionRow(line);
    return row ? [row] : [];
  });
  const evidence = criterionLines
    ?.filter((line) => line.startsWith("Evidence: "))
    .map((line) => line.slice("Evidence: ".length))
    .join("\n");
  return {
    key: { source: "purple_pages", externalId: row.id },
    kind: "plan",
    provenance: "live",
    title,
    ...optional("revision", utcRevision(row.updatedAt)),
    relationship: {
      // Native page and parent IDs identify Pages records, not CRM relationships.
      ...optional("accountName", labeled(overview, "Customer")),
      ...optional("opportunityName", labeled(overview, "Opportunity")),
    },
    ...optional("scope", scope),
    ...optional("criteria", criteria),
    ...optional("evidence", nonblank(evidence)),
  };
}

export function createPurplePagesAdapter(
  config: PurpleReadConfig,
  fetchResponse: PurpleFetch = fetch,
): SourceAdapter<PurplePlan> {
  const read = createPurpleReader(config, fetchResponse);
  return {
    source: "purple_pages",
    pull: () =>
      read(async (list) => {
        const pages = await list("/pages/pages");
        const libraries = new Set(
          pages
            .filter(
              (row) => row.title === libraryTitle && row.parent_id == null,
            )
            .map((row) => row.id),
        );
        const records: PurplePlan[] = [];
        for (const row of pages) {
          if (libraries.has(row.id)) continue;
          const title = nonblank(row.title);
          if (title === undefined)
            throw new PurpleReadError("invalid_response");
          const plan = readPlan(
            row,
            title,
            typeof row.parent_id === "string" && libraries.has(row.parent_id),
          );
          if (plan) records.push(plan);
        }
        return { records };
      }),
  };
}
