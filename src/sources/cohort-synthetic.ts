import type {
  CrmAccount,
  CrmOpportunity,
  EvalInstance,
  EvalRequest,
  LabsGrant,
  SourceRecord,
} from "../contracts/sources.ts";
import {
  generateSyntheticSources,
  type SyntheticEnvironmentInput,
} from "./synthetic.ts";

export type CohortEnvironmentTarget = {
  id: string;
  opportunityId: string;
  type: "traditional" | "labs";
  requestedOn: string;
  provisionedOn: string;
};

export function cohortSyntheticSources(
  records: readonly SourceRecord[],
  targets: readonly CohortEnvironmentTarget[],
) {
  const accounts = new Map(
    records
      .filter((r): r is CrmAccount => r.kind === "account")
      .map((r) => [r.key.externalId, r]),
  );
  const opportunities = new Map(
    records
      .filter((r): r is CrmOpportunity => r.kind === "opportunity")
      .map((r) => [r.key.externalId, r]),
  );
  const acceptedCrmPairs = [...opportunities.values()].flatMap(
    (opportunity) => {
      const account = accounts.get(opportunity.accountId);
      return account ? [{ account, opportunity }] : [];
    },
  );
  const requests: SyntheticEnvironmentInput<EvalRequest>[] = [];
  const members: SyntheticEnvironmentInput<EvalInstance>[] = [];
  const grants: SyntheticEnvironmentInput<LabsGrant>[] = [];
  for (const target of targets) {
    const opportunity = opportunities.get(target.opportunityId);
    if (!opportunity) throw new Error("cohort_environment_crm_missing");
    const relationship = {
      accountId: opportunity.accountId,
      opportunityId: target.opportunityId,
    };
    const revision = "cohort-environments-v1";
    if (target.type === "traditional") {
      const key = {
        source: "eval_instances",
        externalId: `cohort-eval-request:${target.id}`,
      } as const;
      requests.push({
        key,
        kind: "eval_request",
        revision,
        relationship,
        canonicalPovId: target.id,
        status: "provisioned",
        requestedOn: target.requestedOn,
        applicablePlatforms: ["servicenow", "moveworks"],
        evidenceOfNewEngagement: false,
      });
      for (const platform of ["servicenow", "moveworks"] as const)
        members.push({
          key: {
            source: "eval_instances",
            externalId: `${key.externalId}:${platform}`,
          },
          kind: "eval_instance",
          revision,
          relationship,
          requestKey: key,
          canonicalPovId: target.id,
          platform,
          status: "provisioned",
          provisionedOn: target.provisionedOn,
        });
    } else
      grants.push({
        key: { source: "labs", externalId: `cohort-labs-access:${target.id}` },
        kind: "labs_grant",
        revision,
        relationship,
        canonicalPovId: target.id,
        sandboxReference: `cohort-lab-instance:${target.id}`,
        status: "granted",
        grantedOn: target.provisionedOn,
        evidenceOfNewEngagement: false,
      });
  }
  return generateSyntheticSources({
    acceptedCrmPairs,
    requests,
    members,
    grants,
  });
}
