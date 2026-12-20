import type {
  ClosureOutcome,
  EvalInstanceRecord,
  EvalRequestRecord,
  Person,
  Pov,
  PovClosure,
  Product,
  SuccessCriterion,
  Team,
} from "./pov.ts";

export type RegistryOpportunity = {
  id: string;
  accountName: string;
  opportunityName: string;
};

export type RegistryRow = RegistryOpportunity & {
  povId: string;
  name: string;
  lifecycle: Pov["lifecycle"];
  type: Pov["type"];
  primeSeName: string | null;
  teamName: string | null;
};

export type RegistryIndex = {
  rows: RegistryRow[];
  registrationOpportunities: RegistryOpportunity[];
};

export type PovDetail = {
  row: RegistryRow;
  scope: string | null;
  products: Product[];
  criteria: SuccessCriterion[];
  environments: {
    request: EvalRequestRecord;
    instances: EvalInstanceRecord[];
  }[];
  closure: {
    snapshot: PovClosure;
    accountableSeName: string | null;
    teamName: string;
  } | null;
  staffing: {
    currentPrimeSeId: string | null;
    candidates: Pick<Person, "id" | "name">[];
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
  mode: "offline";
  products: Product[];
  teams: Pick<Team, "id" | "name">[];
};
