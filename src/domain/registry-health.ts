import type { Health, Pov, RiskRule } from "../contracts/pov.ts";

export const defaultRiskRules: readonly RiskRule[] = [
  {
    id: "overdue",
    enabled: true,
    severity: "high",
    threshold: null,
    routing: ["prime_se", "manager"],
  },
  {
    id: "manual_risk",
    enabled: true,
    severity: "high",
    threshold: null,
    routing: ["manager"],
  },
  {
    id: "missing_criteria",
    enabled: true,
    severity: "high",
    threshold: null,
    routing: ["prime_se"],
  },
  {
    id: "unassigned",
    enabled: true,
    severity: "high",
    threshold: null,
    routing: ["manager"],
  },
  {
    id: "due_soon",
    enabled: true,
    severity: "medium",
    threshold: 5,
    routing: ["prime_se"],
  },
  {
    id: "inactive",
    enabled: true,
    severity: "medium",
    threshold: 7,
    routing: ["prime_se"],
  },
  {
    id: "missing_source",
    enabled: true,
    severity: "medium",
    threshold: null,
    routing: ["prime_se"],
  },
  {
    id: "commercial_followup",
    enabled: true,
    severity: "medium",
    threshold: 30,
    routing: ["prime_se", "manager"],
  },
];

export type PovHealthInput = Pick<
  Pov,
  | "lifecycle"
  | "primeSeId"
  | "targetCompletionOn"
  | "meaningfulUpdatedAt"
  | "createdAt"
> & {
  manualRiskReason: string | null;
  manualRiskAt: string | null;
  hasCriteria: boolean;
  sourceGap: string | null;
  sourceSignature?: string;
};

export type HealthCondition = {
  rule: RiskRule;
  signature: string;
  reason: string;
};
export type HealthResult = {
  health: Health;
  execution: HealthCondition[];
  data: HealthCondition[];
};

const day = 86_400_000;
const days = (from: string, to: string) =>
  (Date.parse(to) - Date.parse(from)) / day;

function weekdays(from: string, to: string) {
  const distance = days(from, to);
  const completeWeeks = Math.floor(distance / 7);
  let count = completeWeeks * 5;
  const first = new Date(from).getUTCDay();
  for (let i = 1; i <= distance % 7; i++) {
    const weekday = (first + i) % 7;
    if (weekday !== 0 && weekday !== 6) count++;
  }
  return count;
}

export function commercialFollowup(
  winOn: string,
  asOf: string,
  rules: readonly RiskRule[],
) {
  const rule = rules.find(({ id }) => id === "commercial_followup");
  const threshold = rule?.threshold ?? 30;
  if (!rule?.enabled || days(winOn, asOf) < threshold) return undefined;
  return {
    rule,
    signature: winOn,
    reason: `Opportunity still open ${threshold}+ days after a Technical Win.`,
  };
}

export function evaluatePovHealth(
  input: PovHealthInput,
  asOf: string,
  rules: readonly RiskRule[] = defaultRiskRules,
): HealthResult {
  const execution: HealthCondition[] = [];
  const data: HealthCondition[] = [];
  function add(
    list: HealthCondition[],
    id: string,
    signature: string,
    reason: string,
  ) {
    const rule = rules.find((item) => item.id === id);
    if (rule?.enabled) list.push({ rule, signature, reason });
  }
  const { lifecycle, targetCompletionOn } = input;
  if (lifecycle === "closed")
    return { health: "not_assessed", execution, data };
  if (input.manualRiskReason)
    add(
      execution,
      "manual_risk",
      input.manualRiskAt ?? input.manualRiskReason,
      input.manualRiskReason,
    );
  if ((lifecycle === "planned" || lifecycle === "active") && !input.primeSeId)
    add(execution, "unassigned", "no_prime", "Assign an accountable prime SE.");
  if (lifecycle === "active") {
    if (targetCompletionOn && targetCompletionOn < asOf)
      add(
        execution,
        "overdue",
        targetCompletionOn,
        `Active POV is past its ${targetCompletionOn} target.`,
      );
    else if (
      targetCompletionOn &&
      weekdays(asOf, targetCompletionOn) <=
        (rules.find(({ id }) => id === "due_soon")?.threshold ?? 5)
    )
      add(
        execution,
        "due_soon",
        targetCompletionOn,
        `Target completion is ${targetCompletionOn}.`,
      );
    if (!input.hasCriteria)
      add(
        execution,
        "missing_criteria",
        "no_criteria",
        "Document success criteria for the active evaluation.",
      );
    const last = (input.meaningfulUpdatedAt ?? input.createdAt).slice(0, 10);
    const staleAfter =
      rules.find(({ id }) => id === "inactive")?.threshold ?? 7;
    if (days(last, asOf) >= staleAfter)
      add(
        execution,
        "inactive",
        last,
        `No meaningful execution update in ${staleAfter}+ days.`,
      );
  }
  if (input.sourceGap)
    add(
      data,
      "missing_source",
      input.sourceSignature ?? input.sourceGap,
      input.sourceGap,
    );
  const health =
    input.manualRiskReason ||
    execution.some(({ rule }) => rule.severity === "high")
      ? "at_risk"
      : execution.length
        ? "needs_attention"
        : lifecycle === "active"
          ? "on_track"
          : "not_assessed";
  return { health, execution, data };
}
