import { randomUUID } from "node:crypto";
import type { Actor } from "../authorization/policy.ts";
import type {
  CrmRelationship,
  EvalInstance,
  EvalRequest,
  SourceAdapter,
} from "../contracts/sources.ts";
import type { fixtureEvalStore } from "../db/fixture-eval-store.ts";
import type { RegistryStore } from "../db/registry-store.ts";
import { requireAdministrator, WorkspaceError } from "./registry.ts";

export function createFirstFixtureSync(
  store: ReturnType<typeof fixtureEvalStore>,
  registry: Pick<RegistryStore, "integration" | "event">,
  adapter: SourceAdapter<EvalRequest | EvalInstance>,
  now = () => new Date().toISOString(),
) {
  return {
    status(actor: Actor) {
      requireAdministrator(actor);
      return registry.integration();
    },
    async sync(actor: Actor) {
      requireAdministrator(actor);
      const startedAt = now();
      const { records } = await adapter.pull();
      const [request, instance] = records;
      if (
        records.length !== 2 ||
        request?.kind !== "eval_request" ||
        instance?.kind !== "eval_instance" ||
        instance.requestKey.externalId !== request.key.externalId ||
        !request.applicablePlatforms.includes(instance.platform) ||
        !request.canonicalPovId ||
        (instance.canonicalPovId !== undefined &&
          instance.canonicalPovId !== request.canonicalPovId)
      ) {
        throw new WorkspaceError(409, "incompatible_fixture_batch");
      }
      const povId = request.canonicalPovId;
      return store.transact(() => {
        if (registry.integration().revision > 1)
          throw new WorkspaceError(409, "unsupported_fixture_stage");
        const linkedId = store.requestLink(request.key.externalId);
        const target = store.target(povId);
        const agrees = ({
          accountId,
          opportunityId,
          accountName,
          opportunityName,
        }: CrmRelationship) =>
          accountId === target?.accountId &&
          opportunityId === target?.opportunityId &&
          accountName === target?.accountName &&
          opportunityName === target?.opportunityName;
        if (
          target?.type !== "traditional" ||
          (linkedId !== povId && target.lifecycle !== "planned") ||
          (linkedId !== undefined && linkedId !== povId) ||
          !agrees(request.relationship) ||
          !agrees(instance.relationship)
        ) {
          throw new WorkspaceError(409, "fixture_target_unavailable");
        }
        const at = now();
        const result = store.accept(request, instance, povId, at);
        if (result.linked) {
          registry.event({
            id: randomUUID(),
            povId,
            actorId: actor.id,
            kind: "environment_linked",
            occurredAt: at,
            sourceKey: request.key,
            before: null,
            after: { povId, instanceId: instance.key.externalId },
            reason: null,
          });
        }
        store.recordSync({
          id: randomUUID(),
          startedAt,
          finishedAt: at,
          newCount: result.newCount,
          revision: 1,
        });
        return registry.integration();
      });
    },
  };
}
