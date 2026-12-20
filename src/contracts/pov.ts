import type {
  CommercialOutcome,
  CrmAccount,
  EvalPlatform,
  SourceKey,
  SourceModeLabel,
  SourceRecord,
  SourceSystem,
} from "./sources.ts";

export type Id = string;
export type CalendarDate = string;
export type UtcTimestamp = string;
export type Minutes = number;
export type MoneyCents = number;

export type Role = "se" | "manager" | "executive" | "admin";
export type PovType = "traditional" | "labs";
export type PovLifecycle = "planned" | "active" | "on_hold" | "closed";
export type ClosureOutcome =
  "technical_win" | "technical_loss" | "inconclusive" | "cancelled";
export type AcknowledgmentStatus = "received" | "pending" | "not_recorded";
export type AssignmentOrigin = "verified" | "synthetic" | "local";
export type ContributorKind = "servicenow_se" | "collaborator";
export type Health =
  "on_track" | "needs_attention" | "at_risk" | "not_assessed";
export type ReconciliationStatus =
  "complete" | "incomplete" | "unmatched" | "conflict";
export type Geo = NonNullable<CrmAccount["geo"]>;
export type DataMode = "offline" | "hybrid";

export const MOVEWORKS_PRODUCT_ID = "moveworks";

export type OrgDimensions = {
  geo: Geo | null;
  country: string | null;
  usMajorArea: string | null;
};
export type OrgScope = OrgDimensions & { id: Id };
export type Team = { id: Id; name: string; orgScopeId: Id | null };
export type Practice = "AI Foundry" | "Core SE";
export type Person = {
  id: Id;
  name: string;
  role: Role;
  teamId: Id | null;
  practice?: Practice | null;
};
export type TeamManager = { teamId: Id; managerId: Id };

export type Account = OrgDimensions & {
  id: Id;
  name: string;
  ae: string | null;
};
export type Opportunity = {
  id: Id;
  accountId: Id;
  name: string;
  ae: string | null;
  stage: string | null;
  valueCents: MoneyCents | null;
  notes: string[] | null;
  outcome: CommercialOutcome | null;
  closedWonCents: MoneyCents | null;
  closedOn: CalendarDate | null;
  forecastCloseOn: CalendarDate | null;
  primeSeId: Id | null;
  teamId: Id | null;
};

export type SyntheticOrgMapping = {
  id: Id;
  subject: { kind: "account" | "opportunity"; id: Id };
  provenance: string;
} & (
  | { field: "prime_se_id" | "team_id"; value: Id }
  | { field: "geo"; value: Geo }
  | { field: "country" | "us_major_area"; value: string }
);

export type Product = {
  id: Id;
  name: string;
  vendor: "moveworks" | "servicenow";
  enabled: boolean;
};
export type PovProduct = { povId: Id; productId: Id };

export type ManualEscalation = {
  reason: string;
  escalatedAt: UtcTimestamp;
  escalatedById: Id;
};

export type Pov = {
  id: Id;
  opportunityId: Id;
  name: string;
  type: PovType;
  lifecycle: PovLifecycle;
  primeSeId: Id | null;
  teamId: Id | null;
  assignmentOrigin: AssignmentOrigin | null;
  everAssigned: boolean;
  plannedStartOn: CalendarDate | null;
  actualStartOn: CalendarDate | null;
  targetCompletionOn: CalendarDate | null;
  scope: string | null;
  nextSteps: string | null;
  risks: string | null;
  meaningfulUpdatedAt: UtcTimestamp | null;
  manualEscalation: ManualEscalation | null;
  createdAt: UtcTimestamp;
  updatedAt: UtcTimestamp;
};

export type SuccessCriterion = {
  id: Id;
  povId: Id;
  text: string;
  target: string | null;
  mandatory: boolean;
  result: string | null;
  evidence: string | null;
  position: number;
  source?: {
    planId: string;
    revision: string | null;
    criterionId: string | null;
    position: number;
  } | null;
};

export type PovContributor = {
  povId: Id;
  seId: Id;
  kind: ContributorKind;
  assignedAt: UtcTimestamp;
};

export type PovEffort = {
  id: Id;
  povId: Id;
  seId: Id;
  workDate: CalendarDate;
  minutes: Minutes;
  contributorTeamId: Id | null;
  createdAt: UtcTimestamp;
  updatedAt: UtcTimestamp;
};

export type CriterionResultSnapshot = Omit<
  SuccessCriterion,
  "povId" | "position"
>;
export type TechnicalWinEvidence = {
  criteriaResults: CriterionResultSnapshot[];
  acknowledgmentStatus: AcknowledgmentStatus;
  acknowledgmentEvidence: string | null;
  supportingNotes: string | null;
  objections: string | null;
  commercialNextSteps: string | null;
};

export type PovClosure = {
  povId: Id;
  completedOn: CalendarDate;
  rationale: string;
  recordedAt: UtcTimestamp;
  recordedById: Id;
  teamId: Id;
  actualStartOn: CalendarDate | null;
} & (
  | {
      outcome: "technical_win";
      accountableSeId: Id;
      winOn: CalendarDate;
      evidence: TechnicalWinEvidence;
    }
  | {
      outcome: "technical_loss" | "inconclusive";
      accountableSeId: Id;
      winOn: null;
      evidence: null;
    }
  | {
      outcome: "cancelled";
      accountableSeId: Id | null;
      winOn: null;
      evidence: null;
    }
);

export type JsonValue =
  null | boolean | string | number | JsonValue[] | { [key: string]: JsonValue };

export type ActivityEvent = {
  id: Id;
  povId: Id | null;
  actorId: Id | null;
  kind: string;
  occurredAt: UtcTimestamp;
  sourceKey: SourceKey | null;
  before: JsonValue;
  after: JsonValue;
  reason: string | null;
};

export type SourceSnapshot = {
  record: SourceRecord;
  acceptedAt: UtcTimestamp;
};
export type EvalRequestRecord = {
  externalId: Id;
  status: string;
  requestedOn: CalendarDate | null;
  applicablePlatforms: EvalPlatform[];
};
export type EvalInstanceRecord = {
  externalId: Id;
  requestId: Id;
  platform: EvalPlatform;
  status: string;
  provisionedOn: CalendarDate | null;
  retiredOn: CalendarDate | null;
};
export type LabsGrantRecord = {
  externalId: Id;
  sandboxReference: string | null;
  status: string;
  grantedOn: CalendarDate | null;
  endsOn: CalendarDate | null;
};
export type PlanLink = {
  sourceKey: SourceKey<"purple_pages">;
  opportunityId: Id;
  povId: Id | null;
  linkedAt: UtcTimestamp;
};
export type EnvironmentLink = {
  sourceKey: SourceKey<"eval_instances" | "labs">;
  povId: Id;
  linkedAt: UtcTimestamp;
};
export type LinkDecision = {
  sourceKey: SourceKey<"purple_pages" | "eval_instances" | "labs">;
  actorId: Id;
  decidedAt: UtcTimestamp;
  reason: string;
} & (
  | { disposition: "link"; povId: Id }
  | { disposition: "unlink" | "dismiss"; povId: Id | null }
);

export type SyncAttemptStatus = "running" | "succeeded" | "failed" | "blocked";
export type SyncRun = {
  id: Id;
  sourceSystem: SourceSystem;
  sourceMode: DataMode;
  sourceLabel: SourceModeLabel;
  status: SyncAttemptStatus;
  startedAt: UtcTimestamp;
  finishedAt: UtcTimestamp | null;
  processedCount: number;
  matchedCount: number;
  newCount: number;
  unmatchedCount: number;
  conflictingCount: number;
  sanitizedError: string | null;
};
export type SourceSyncState = {
  sourceSystem: SourceSystem;
  lastAttemptId: Id;
  lastSuccessId: Id | null;
  checkpoint: string | null;
};
export type ReconciliationIssue = {
  id: Id;
  issueKey: string;
  kind: string;
  status: "open" | "resolved" | "dismissed";
  sourceKey: SourceKey | null;
  povId: Id | null;
  opportunityId: Id | null;
  details: string;
  firstSeenAt: UtcTimestamp;
  lastSeenAt: UtcTimestamp;
  decidedById: Id | null;
  decidedAt: UtcTimestamp | null;
  disposition: string | null;
  reason: string | null;
};

export type RiskSeverity = "high" | "medium";
export type RiskRoute = "prime_se" | "manager" | "team_queue" | "admin_queue";
export type RiskRule = {
  id: Id;
  enabled: boolean;
  severity: RiskSeverity;
  threshold: number | null;
  routing: RiskRoute[];
};
export type Notification = {
  id: Id;
  ruleId: Id;
  subjectKind: "pov" | "opportunity" | "reconciliation_issue";
  subjectId: Id;
  recipientKind: "person" | "team" | "admin_queue";
  recipientId: Id;
  conditionSignature: string;
  occurrence: number;
  severity: RiskSeverity;
  reason: string;
  openedAt: UtcTimestamp;
  acknowledgedAt: UtcTimestamp | null;
  acknowledgedById: Id | null;
  resolvedAt: UtcTimestamp | null;
  resolvedById: Id | null;
  resolutionReason: string | null;
};
export type WorkspaceState = {
  sourceMode: DataMode;
  seedAnchor: CalendarDate | null;
  stagedSourceRevision: number;
};
