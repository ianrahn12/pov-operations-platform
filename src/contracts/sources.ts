export type SourceSystem =
  "purple_crm" | "purple_pages" | "eval_instances" | "labs";

export type SourceModeLabel = "live" | "fixture" | "synthetic";

export type SourceKey<Source extends SourceSystem = SourceSystem> = {
  source: Source;
  externalId: string;
};

type SourceRecordBase<Source extends SourceSystem, Kind extends string> = {
  key: SourceKey<Source>;
  kind: Kind;
  provenance: SourceModeLabel;
  revision?: string;
};

export type CrmAccount = SourceRecordBase<"purple_crm", "account"> & {
  name: string;
  ae?: string | null;
  geo?: "AMS" | "EMEA" | "APAC" | null;
  country?: string | null;
  usMajorArea?: string | null;
  note?: CrmNoteProvenance;
};

export type CommercialOutcome = "pending" | "won" | "lost";

type CrmNoteProvenance = {
  sourceId: string;
  revision?: string;
};

export type CrmOpportunity = SourceRecordBase<"purple_crm", "opportunity"> & {
  accountId: string;
  name: string;
  ae?: string | null;
  stage?: string | null;
  valueCents?: number | null;
  notes?: string[] | null;
  outcome?: CommercialOutcome | null;
  closedWonCents?: number | null;
  closedOn?: string | null;
  forecastCloseOn?: string | null;
  note?: CrmNoteProvenance;
};

export type CrmRelationship = {
  accountId?: string;
  opportunityId?: string;
  accountName?: string;
  opportunityName?: string;
};

export type PurplePlan = SourceRecordBase<"purple_pages", "plan"> & {
  relationship: CrmRelationship;
  title: string;
  scope?: string | null;
  criteria?: SourceCriterion[] | null;
  evidence?: string | null;
  canonicalPovId?: string;
};

type SourceCriterion = {
  sourceId?: string;
  text: string;
  target?: string;
  mandatory?: boolean;
  result?: string;
  evidence?: string;
};

export type EvalPlatform = "servicenow" | "moveworks";

type EnvironmentContext = {
  relationship: CrmRelationship;
  canonicalPovId?: string;
  ownerId?: string;
  planKey?: SourceKey<"purple_pages">;
};

export type EvalRequest = SourceRecordBase<"eval_instances", "eval_request"> &
  EnvironmentContext & {
    status: string;
    requestedOn?: string;
    applicablePlatforms: EvalPlatform[];
    evidenceOfNewEngagement?: boolean;
  };

export type EvalInstance = SourceRecordBase<"eval_instances", "eval_instance"> &
  EnvironmentContext & {
    requestKey: SourceKey<"eval_instances">;
    platform: EvalPlatform;
    status: string;
    provisionedOn?: string;
    retiredOn?: string;
  };

export type LabsGrant = SourceRecordBase<"labs", "labs_grant"> &
  EnvironmentContext & {
    sandboxReference?: string;
    status: string;
    grantedOn?: string;
    endsOn?: string;
    evidenceOfNewEngagement?: boolean;
  };

export type SourceRecord =
  | CrmAccount
  | CrmOpportunity
  | PurplePlan
  | EvalRequest
  | EvalInstance
  | LabsGrant;

export type SourceBatch<Record extends SourceRecord = SourceRecord> = {
  records: readonly Record[];
  nextCheckpoint?: string;
};

export interface SourceAdapter<Record extends SourceRecord = SourceRecord> {
  readonly source: Record["key"]["source"];
  pull(checkpoint?: string): Promise<SourceBatch<Record>>;
}
