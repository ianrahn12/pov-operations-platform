import type {
  CrmAccount,
  EvalInstance,
  EvalRequest,
  LabsGrant,
  SourceRecord,
} from "../contracts/sources.ts";
import {
  generateSyntheticSources,
  type SyntheticEnvironmentInput,
} from "./synthetic.ts";

export function stagedSyntheticSources(
  records: readonly SourceRecord[],
  revision: number,
  anchor: string,
) {
  const accounts = new Map(
    records
      .filter((r): r is CrmAccount => r.kind === "account")
      .map((r) => [r.key.externalId, r]),
  );
  const acceptedCrmPairs = records.flatMap((opportunity) => {
    if (opportunity.kind !== "opportunity") return [];
    const account = accounts.get(opportunity.accountId);
    return account ? [{ account, opportunity }] : [];
  });
  const pairs = acceptedCrmPairs.map(({ opportunity }) => ({
    accountId: opportunity.accountId,
    opportunityId: opportunity.key.externalId,
  }));
  const requests: SyntheticEnvironmentInput<EvalRequest>[] = [];
  const members: SyntheticEnvironmentInput<EvalInstance>[] = [];
  const grants: SyntheticEnvironmentInput<LabsGrant>[] = [];
  const pair = pairs[0];
  if (pair && revision > 0) {
    const key = {
      source: "eval_instances",
      externalId: `synthetic-request:${pair.opportunityId}`,
    } as const;
    requests.push({
      key,
      kind: "eval_request",
      relationship: pair,
      status: "requested",
      requestedOn: anchor,
      applicablePlatforms: ["servicenow", "moveworks"],
      evidenceOfNewEngagement: true,
    });
    for (const [stage, platform, suffix] of [
      [1, "servicenow", "sn"],
      [2, "moveworks", "mw"],
      [3, "servicenow", "sn-replacement"],
    ] as const) {
      if (revision < stage) continue;
      const retired = stage === 1 && revision >= 3;
      members.push({
        key: {
          source: "eval_instances",
          externalId: `${key.externalId}:${suffix}`,
        },
        kind: "eval_instance",
        relationship: pair,
        requestKey: key,
        platform,
        status: retired ? "retired" : "provisioned",
        provisionedOn: anchor,
        ...(retired ? { retiredOn: anchor } : {}),
      });
    }
  }
  const labsPair = pairs[1] ?? pair;
  if (labsPair) {
    for (const suffix of ["a", "b"]) {
      grants.push({
        key: {
          source: "labs",
          externalId: `synthetic-access:${labsPair.opportunityId}:${suffix}`,
        },
        kind: "labs_grant",
        relationship: labsPair,
        status: "granted",
        grantedOn: anchor,
        sandboxReference: `synthetic-sandbox:${labsPair.opportunityId}`,
        evidenceOfNewEngagement: true,
      });
    }
  }
  return generateSyntheticSources({
    acceptedCrmPairs,
    requests,
    members,
    grants,
  });
}
