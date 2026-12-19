import type {
  CrmAccount,
  CrmOpportunity,
  EvalInstance,
  EvalRequest,
  LabsGrant,
  SourceKey,
} from "../contracts/sources.ts";

type CrmPairIds = { accountId: string; opportunityId: string };

export type AcceptedCrmPair = {
  account: CrmAccount;
  opportunity: CrmOpportunity;
};

// This pair comes from successful plan resolution, not the plan's raw relationship.
export type AcceptedPlanContext = CrmPairIds & {
  key: SourceKey<"purple_pages">;
};

export type SyntheticEnvironmentInput<
  Row extends EvalRequest | EvalInstance | LabsGrant,
> = Omit<Row, "provenance" | "relationship"> & { relationship: CrmPairIds };

export type SyntheticSourceInput = {
  acceptedCrmPairs: readonly AcceptedCrmPair[];
  acceptedPlans?: readonly AcceptedPlanContext[];
  requests?: readonly SyntheticEnvironmentInput<EvalRequest>[];
  members?: readonly SyntheticEnvironmentInput<EvalInstance>[];
  grants?: readonly SyntheticEnvironmentInput<LabsGrant>[];
};

export function generateSyntheticSources({
  acceptedCrmPairs,
  acceptedPlans = [],
  requests = [],
  members = [],
  grants = [],
}: SyntheticSourceInput) {
  const crmPairs = new Map<string, AcceptedCrmPair>();
  for (const pair of acceptedCrmPairs) {
    const { account, opportunity } = pair;
    if (
      account.provenance === "live" &&
      opportunity.provenance === "live" &&
      account.key.externalId === opportunity.accountId
    ) {
      crmPairs.set(opportunity.key.externalId, pair);
    }
  }

  const plans = new Map(
    acceptedPlans.map((plan) => [plan.key.externalId, plan]),
  );
  const deferred: {
    key: SourceKey<"eval_instances" | "labs">;
    reason: "unaccepted_crm_pair";
  }[] = [];

  function normalize<Row extends EvalRequest | EvalInstance | LabsGrant>(
    rows: readonly SyntheticEnvironmentInput<Row>[],
  ) {
    return rows.flatMap((row) => {
      const { relationship, planKey, ...facts } = row;
      const { accountId, opportunityId } = relationship;
      const pair = crmPairs.get(opportunityId);
      if (!pair || pair.account.key.externalId !== accountId) {
        deferred.push({ key: { ...row.key }, reason: "unaccepted_crm_pair" });
        return [];
      }

      const plan = planKey && plans.get(planKey.externalId);
      const context =
        plan?.accountId === accountId && plan.opportunityId === opportunityId
          ? { planKey: plan.key }
          : {};
      return [
        structuredClone({
          ...facts,
          ...context,
          relationship: {
            accountId,
            opportunityId,
            accountName: pair.account.name,
            opportunityName: pair.opportunity.name,
          },
          provenance: "synthetic" as const,
        }),
      ];
    });
  }

  return {
    evalInstances: [
      ...normalize<EvalRequest>(requests),
      ...normalize<EvalInstance>(members),
    ],
    labs: normalize<LabsGrant>(grants),
    deferred,
  };
}
