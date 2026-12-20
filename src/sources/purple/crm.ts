import type {
  CommercialOutcome,
  CrmAccount,
  CrmOpportunity,
  SourceAdapter,
} from "../../contracts/sources.ts";
import {
  createPurpleReader,
  type JsonObject,
  jsonObject,
  type PurpleFetch,
  type PurpleReadConfig,
  PurpleReadError,
  type PurpleRow,
  readId,
} from "./transport.ts";
import {
  cents,
  nonblank,
  optional,
  utcDate,
  utcRevision,
} from "./validation.ts";

type NoteCandidate = { row: PurpleRow; fields: JsonObject };
type NoteIndex = Map<string, NoteCandidate | null>;
const accountMarker = "POVOPS_ACCOUNT_V1";
const opportunityMarker = "POVOPS_OPPORTUNITY_V1";

function registerNote(index: NoteIndex, id: string, note: NoteCandidate) {
  index.set(id, index.has(id) ? null : note);
}

function collectNotes(activities: PurpleRow[]) {
  const accounts: NoteIndex = new Map();
  const opportunities: NoteIndex = new Map();
  for (const row of activities) {
    if (row.type !== "note" || typeof row.subject !== "string") continue;
    const separator = row.subject.indexOf(" ");
    if (separator < 0) continue;
    const marker = row.subject.slice(0, separator);
    if (marker !== accountMarker && marker !== opportunityMarker) continue;
    let fields: JsonObject | undefined;
    try {
      fields = jsonObject(JSON.parse(row.subject.slice(separator + 1)));
    } catch {
      continue;
    }
    if (fields?.dataset !== "POVOPS_PURPLE_V1") continue;
    const id = readId(
      marker === accountMarker ? row.accountId : fields.crmOpportunityId,
    );
    if (id) {
      registerNote(marker === accountMarker ? accounts : opportunities, id, {
        row,
        fields,
      });
    }
  }
  return { accounts, opportunities };
}

function nullable<T>(value: unknown, parse: (value: unknown) => T | undefined) {
  return value === null ? null : parse(value);
}

function parseEmail(value: unknown): string | undefined {
  if (typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    return value;
  }
}

function noteProvenance(row: PurpleRow) {
  return {
    sourceId: row.id,
    ...optional("revision", utcRevision(row.updatedAt)),
  };
}

function accountNote(candidate: NoteCandidate | null | undefined) {
  if (!candidate) return {};
  const { row, fields } = candidate;
  const ae = nullable(fields.aeEmail, parseEmail);
  const geo = nullable(fields.geo, (value) =>
    value === "AMS" || value === "EMEA" || value === "APAC" ? value : undefined,
  );
  const country = nullable(fields.country, (value) =>
    typeof value === "string" && /^[A-Z]{2}$/.test(value) ? value : undefined,
  );
  const usMajorArea = nullable(fields.usMajorArea, nonblank);
  if (
    ("aeEmail" in fields && ae === undefined) ||
    ("geo" in fields && geo === undefined) ||
    ("country" in fields && country === undefined) ||
    ("usMajorArea" in fields && usMajorArea === undefined) ||
    (typeof usMajorArea === "string" && country !== "US")
  ) {
    return {};
  }
  return {
    ...optional("ae", ae),
    ...optional("geo", geo),
    ...optional("country", country),
    ...optional("usMajorArea", usMajorArea),
    note: noteProvenance(row),
  };
}

function parseNotes(value: unknown): string[] | undefined {
  if (typeof value === "string") return [value];
  if (Array.isArray(value) && value.every((note) => typeof note === "string")) {
    return value;
  }
}

function opportunityNote(
  candidate: NoteCandidate | null | undefined,
  accountId: string,
  outcome: CommercialOutcome | null | undefined,
  nativeClose: string | null | undefined,
) {
  if (!candidate || candidate.row.accountId !== accountId) return {};
  const { row, fields } = candidate;
  const ae = nullable(fields.aeEmail, parseEmail);
  const notes = nullable(fields.notes, parseNotes);
  const actualClose = nullable(fields.actualCloseDate, utcDate);
  const actualWon = nullable(fields.actualWonAmount, cents);
  if (
    ("aeEmail" in fields && ae === undefined) ||
    ("notes" in fields && notes === undefined) ||
    ("actualCloseDate" in fields && actualClose === undefined) ||
    ("actualWonAmount" in fields && actualWon === undefined)
  ) {
    return {};
  }
  const wonDateDisagrees =
    outcome === "won" &&
    typeof nativeClose === "string" &&
    typeof actualClose === "string" &&
    nativeClose !== actualClose;
  return {
    ...optional("ae", ae),
    ...optional("notes", notes),
    ...optional(
      "closedOn",
      actualClose === null ||
        (!wonDateDisagrees && (outcome === "won" || outcome === "lost"))
        ? actualClose
        : undefined,
    ),
    ...optional(
      "closedWonCents",
      actualWon === null || outcome === "won" ? actualWon : undefined,
    ),
    note: noteProvenance(row),
  };
}

function commercialOutcome(
  stage: string | null | undefined,
): CommercialOutcome | null | undefined {
  switch (stage) {
    case "prospecting":
    case "qualification":
    case "proposal":
    case "negotiation":
      return "pending";
    case "closed_won":
      return "won";
    case "closed_lost":
      return "lost";
    case undefined:
      return undefined;
    default:
      return null;
  }
}

export function createPurpleCrmAdapter(
  config: PurpleReadConfig,
  fetchResponse: PurpleFetch = fetch,
): SourceAdapter<CrmAccount | CrmOpportunity> {
  const read = createPurpleReader(config, fetchResponse);
  return {
    source: "purple_crm",
    pull: () =>
      read(async (list) => {
        const accounts = await list("/crm/accounts");
        const opportunities = await list("/crm/opportunities");
        const notes = collectNotes(await list("/crm/activities"));
        const accountIds = new Set(accounts.map(({ id }) => id));
        const accountRecords = accounts.map((row): CrmAccount => {
          const name = nonblank(row.name);
          if (name === undefined) throw new PurpleReadError("invalid_response");
          return {
            key: { source: "purple_crm", externalId: row.id },
            kind: "account",
            provenance: "live",
            name,
            ...optional("revision", utcRevision(row.updatedAt)),
            ...accountNote(notes.accounts.get(row.id)),
          };
        });
        const opportunityRecords = opportunities.map((row): CrmOpportunity => {
          const name = nonblank(row.name);
          const accountId = readId(row.accountId);
          if (
            name === undefined ||
            !accountId ||
            !accountIds.has(accountId) ||
            accountIds.has(row.id)
          ) {
            throw new PurpleReadError("invalid_response");
          }
          const stage = nullable(row.stage, nonblank);
          const outcome = commercialOutcome(stage);
          const nativeClose = nullable(row.closeDate, utcDate);
          const value =
            row.amount === null || row.currency === "USD"
              ? nullable(row.amount, cents)
              : undefined;
          return {
            key: { source: "purple_crm", externalId: row.id },
            kind: "opportunity",
            provenance: "live",
            name,
            accountId,
            ...optional("revision", utcRevision(row.updatedAt)),
            ...optional("stage", stage),
            ...optional("outcome", outcome),
            ...optional("valueCents", value),
            ...optional(
              "forecastCloseOn",
              outcome === "pending" ? nativeClose : undefined,
            ),
            ...opportunityNote(
              notes.opportunities.get(row.id),
              accountId,
              outcome,
              nativeClose,
            ),
          };
        });
        return { records: [...accountRecords, ...opportunityRecords] };
      }),
  };
}
