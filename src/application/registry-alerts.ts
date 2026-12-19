import { randomUUID } from "node:crypto";
import type { Actor } from "../authorization/policy.ts";
import type { Notification } from "../contracts/pov.ts";
import type { RegistryNotification } from "../contracts/registry.ts";
import type { RegistryStore } from "../db/registry-store.ts";
import {
  commercialFollowup,
  evaluatePovHealth,
  type HealthCondition,
} from "../domain/registry-health.ts";

type Recipient = Pick<Notification, "recipientKind" | "recipientId">;
type Subject = Pick<Notification, "subjectKind" | "subjectId">;
const adminQueue: Recipient = {
  recipientKind: "admin_queue",
  recipientId: "admin",
};
const identity = (n: Subject & Recipient & Pick<Notification, "ruleId">) =>
  JSON.stringify([
    n.ruleId,
    n.subjectKind,
    n.subjectId,
    n.recipientKind,
    n.recipientId,
  ]);

export function createRegistryAlerts(store: RegistryStore) {
  function recipients(
    condition: HealthCondition,
    primeSeId: string | null,
    teamId: string | null,
  ): Recipient[] {
    const result: Recipient[] = [];
    const queue: Recipient =
      teamId && store.managerIds(teamId).length
        ? { recipientKind: "team", recipientId: teamId }
        : adminQueue;
    for (const route of condition.rule.routing) {
      result.push(
        route === "admin_queue"
          ? adminQueue
          : route === "prime_se" && primeSeId
            ? { recipientKind: "person", recipientId: primeSeId }
            : queue,
      );
    }
    return result;
  }

  function refresh(at: string) {
    const date = at.slice(0, 10);
    const rules = store.riskRules();
    const desired = new Map<
      string,
      Subject & Recipient & { condition: HealthCondition }
    >();
    function add(
      condition: HealthCondition,
      subject: Subject,
      routes: Recipient[],
    ) {
      for (const route of routes) {
        const item = { ...subject, ...route, condition };
        desired.set(identity({ ...item, ruleId: condition.rule.id }), item);
      }
    }
    for (const pov of store.list()) {
      const inputs = store.healthInputs(pov.povId);
      if (!inputs) continue;
      const { execution, data } = evaluatePovHealth(inputs, date, rules);
      for (const condition of [...execution, ...data]) {
        add(
          condition,
          { subjectKind: "pov", subjectId: pov.povId },
          recipients(condition, pov.primeSeId, pov.teamId),
        );
      }
    }
    for (const win of store.earliestPendingWins()) {
      const condition = commercialFollowup(win.winOn, date, rules);
      if (condition)
        add(
          condition,
          { subjectKind: "opportunity", subjectId: win.opportunityId },
          recipients(condition, win.primeSeId, win.teamId),
        );
    }
    const sourceRule = rules.find(({ id }) => id === "missing_source");
    if (sourceRule?.enabled) {
      for (const issue of store.unmatchedIssues()) {
        add(
          {
            rule: sourceRule,
            signature: issue.id,
            reason: "Review an unmatched source record.",
          },
          { subjectKind: "reconciliation_issue", subjectId: issue.id },
          [adminQueue],
        );
      }
    }

    const latest = new Map<string, Notification>();
    for (const alert of store.notifications()) {
      const key = identity(alert);
      if ((latest.get(key)?.occurrence ?? 0) < alert.occurrence)
        latest.set(key, alert);
    }
    for (const [key, alert] of latest) {
      if (!desired.has(key) && alert.resolvedAt === null)
        store.resolveNotification(
          alert.id,
          at,
          null,
          "Condition cleared or recipient changed.",
        );
      else if (!desired.has(key) && alert.resolvedById !== null)
        store.clearManualNotificationSuppression(alert.id);
    }
    for (const [key, { condition, ...item }] of desired) {
      const previous = latest.get(key);
      const signature = JSON.stringify([
        condition.signature,
        condition.rule.severity,
        condition.rule.threshold,
        condition.reason,
      ]);
      if (
        previous &&
        previous.conditionSignature === signature &&
        (previous.resolvedAt === null || previous.resolvedById !== null)
      )
        continue;
      if (previous && previous.resolvedAt === null)
        store.resolveNotification(previous.id, at, null, "Condition changed.");
      store.saveRule(condition.rule, true);
      store.openNotification({
        ...item,
        id: randomUUID(),
        ruleId: condition.rule.id,
        severity: condition.rule.severity,
        reason: condition.reason,
        conditionSignature: signature,
        openedAt: at,
        occurrence: (previous?.occurrence ?? 0) + 1,
      });
    }
  }

  function owns(actor: Actor, n: Notification) {
    return n.recipientKind === "person"
      ? n.recipientId === actor.id
      : n.recipientKind === "team"
        ? actor.role === "manager" &&
          actor.managedTeamIds.includes(n.recipientId)
        : actor.role === "admin";
  }

  function view(
    actor: Actor,
    n: Notification,
    target: RegistryNotification["target"],
  ): RegistryNotification {
    const {
      id,
      severity,
      reason,
      openedAt,
      acknowledgedAt,
      resolvedAt,
      resolutionReason,
    } = n;
    return {
      id,
      severity,
      reason,
      openedAt,
      acknowledgedAt,
      resolvedAt,
      resolutionReason,
      target,
      owner: store.notificationOwner(n.recipientKind, n.recipientId),
      canAct: owns(actor, n) && resolvedAt === null,
    };
  }

  return { refresh, owns, view };
}
