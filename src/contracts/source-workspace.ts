import type { EvalInstanceRecord, EvalRequestRecord } from "./pov.ts";
import type { PurplePlan, SourceModeLabel, SourceSystem } from "./sources.ts";

export const workspaceResetConfirmation = "RESET SYNTHETIC WORKSPACE";

export const sourceNames = {
  purple_crm: "CRM",
  purple_pages: "Pages",
  eval_instances: "Eval Instances",
  labs: "Labs",
} as const;

export const requiredSourceLabels = {
  plan: "A Pages plan is not linked.",
  criteria: "Working success criteria are missing.",
  servicenow: "An applicable ServiceNow Eval Instance is missing.",
  moveworks: "An applicable Moveworks Eval Instance is missing.",
  labs: "An individual Labs access grant is missing.",
};

export function sourceStatusMessage(message: string): string {
  switch (message) {
    case "Sync Purple CRM successfully before importing dependent records.":
      return "Sync CRM successfully before importing dependent records.";
    case "The latest Purple CRM refresh failed. Retained records are last known.":
      return "The latest CRM refresh failed. Retained records are last known.";
    default:
      return message;
  }
}

export type SourceCounts = {
  processed: number;
  matched: number;
  added: number;
  unmatched: number;
  conflicting: number;
};

export type SourceRun = SourceCounts & {
  status: "succeeded" | "failed" | "blocked";
  error: string | null;
  startedAt: string;
  finishedAt: string;
};

export type SourceIssue = {
  id: string;
  kind: string;
  source: SourceSystem | null;
  externalId: string | null;
  povId: string | null;
  opportunityId: string | null;
  details: string;
  candidates?: { id: string; label: string }[];
};

export type IntegrationSourcesView = {
  mode: "offline" | "hybrid";
  seedAnchor: string;
  revision: number;
  environmentScenario: "plan_backed" | "staged";
  requestCount: number;
  instanceCount: number;
  grantCount: number;
  sources: {
    source: SourceSystem;
    label: SourceModeLabel;
    attempt: SourceRun | null;
    lastSuccessfulSyncAt: string | null;
    stale: boolean;
  }[];
  issues: SourceIssue[];
};

export type PovSourcesView = {
  availablePlans: ({
    id: string;
    revision: string | null;
    linked: boolean;
  } & Pick<PurplePlan, "title" | "scope" | "criteria">)[];
  canApplyPlan: boolean;
  canLinkPlan: boolean;
  workspaceRevision: string;
  scopeProvenance: {
    planId: string;
    revision: string | null;
    appliedAt: string;
    actorId: string;
  } | null;
  canResolve: boolean;
  requirements: {
    missing: (keyof typeof requiredSourceLabels)[];
    complete: boolean;
  };
  issues: SourceIssue[];
  status: "conflict" | "unmatched" | "complete" | "incomplete";
  plans: ({ id: string; revision: string | null } & Pick<
    PurplePlan,
    "title" | "scope" | "criteria"
  >)[];
  environments: {
    provenance: SourceModeLabel | null;
    request: EvalRequestRecord;
    instances: EvalInstanceRecord[];
  }[];
  grants: {
    provenance: SourceModeLabel | null;
    id: string;
    sandboxReference: string | null;
    status: string;
    grantedOn: string | null;
    endsOn: string | null;
  }[];
};
