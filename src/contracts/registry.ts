import type {
  ClosureOutcome,
  ActivityEvent,
  DataMode,
  Health,
  LabsGrantRecord,
  Notification,
  EvalInstanceRecord,
  EvalRequestRecord,
  Person,
  Pov,
  PovClosure,
  PovContributor,
  PovEffort,
  Product,
  SuccessCriterion,
  Team,
  RiskRule,
  ReconciliationStatus,
} from "./pov.ts";

export type RegistryOpportunity = {
  id: string;
  accountName: string;
  opportunityName: string;
};
export type StaffingCandidate = Pick<Person, "id" | "name"> & {
  practice: Person["practice"];
};
export type ContributorCandidate = StaffingCandidate & {
  teamId: string | null;
  teamName: string | null;
};

export type RegistryRow = RegistryOpportunity & {
  povId: string;
  name: string;
  lifecycle: Pov["lifecycle"];
  type: Pov["type"];
  primeSeName: string | null;
  teamName: string | null;
  health: Health;
  reconciliation: ReconciliationStatus | null;
  targetCompletionOn: string | null;
  productNames: string[];
};

export type CriterionInput = Pick<
  SuccessCriterion,
  "text" | "target" | "mandatory" | "result" | "evidence"
>;
export type ExecutionInput = Pick<
  Pov,
  | "name"
  | "plannedStartOn"
  | "actualStartOn"
  | "targetCompletionOn"
  | "scope"
  | "nextSteps"
  | "risks"
> & {
  lifecycle: Exclude<Pov["lifecycle"], "closed">;
  criteria: CriterionInput[];
  productIds: string[];
};
export type RegistryEffort = PovEffort & {
  seName: string;
  teamName: string | null;
};
export type RegistryNotification = Pick<
  Notification,
  | "id"
  | "severity"
  | "reason"
  | "openedAt"
  | "acknowledgedAt"
  | "resolvedAt"
  | "resolutionReason"
> & {
  owner: string;
  target: { href: string; label: string } | null;
  canAct: boolean;
};
export type OperationsWorkspace = {
  owned: RegistryRow[];
  collaborating: RegistryRow[];
  team: RegistryRow[];
  effort: (Omit<RegistryEffort, "povId"> & {
    povId: string | null;
    povName: string;
    currentDetailVisible: boolean;
  })[];
  notifications: RegistryNotification[];
};

export type RegistryIndex = {
  rows: RegistryRow[];
  registrationOpportunities: RegistryOpportunity[];
};

export type PovDetail = {
  row: RegistryRow;
  healthReasons: { ruleId: RiskRule["id"]; reason: string }[] | null;
  access: "full" | "participation";
  scope: string | null;
  execution: Pick<
    Pov,
    | "plannedStartOn"
    | "actualStartOn"
    | "targetCompletionOn"
    | "nextSteps"
    | "risks"
    | "meaningfulUpdatedAt"
  >;
  commercial: {
    stage: string | null;
    valueCents: number | null;
    outcome: string | null;
    closedOn: string | null;
    forecastCloseOn: string | null;
    ae: string | null;
  } | null;
  contributors: (PovContributor & {
    name: string;
    practice: Person["practice"];
    teamId: string | null;
    teamName: string | null;
  })[];
  canRevokeContributors: boolean;
  activity: (ActivityEvent & { actorName: string | null })[];
  effort: RegistryEffort[];
  canWriteOwnEffort: boolean;
  executionEditor: {
    products: Product[];
    manualRiskReason: string | null;
  } | null;
  products: Product[];
  criteria: SuccessCriterion[];
  environments: {
    request: EvalRequestRecord;
    instances: EvalInstanceRecord[];
  }[];
  labs: LabsGrantRecord[];
  closure: {
    snapshot: PovClosure;
    accountableSeName: string | null;
    teamName: string;
  } | null;
  staffing: {
    currentPrimeSeId: string | null;
    currentTeamId: string | null;
    candidates: StaffingCandidate[];
    teams: {
      id: string;
      name: string;
      candidates: StaffingCandidate[];
    }[];
    contributorCandidates: ContributorCandidate[];
  } | null;
  closureOutcomes: ClosureOutcome[];
};

export type FixtureIntegration = {
  seedAnchor: string;
  revision: number;
  requestCount: number;
  instanceCount: number;
  lastSuccessfulSyncAt: string | null;
};

export type RegistrySettings = {
  mode: DataMode;
  products: Product[];
  teams: Pick<Team, "id" | "name">[];
  riskRules: RiskRule[];
};
