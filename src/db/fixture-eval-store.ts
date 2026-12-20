import type { DatabaseSync } from "node:sqlite";
import type { EvalInstance, EvalRequest } from "../contracts/sources.ts";
import { insertSourceRecord } from "./fixture-seed.ts";
import { writeTransaction } from "./transactions.ts";

export function fixtureEvalStore(database: DatabaseSync) {
  return {
    transact: <Result>(write: () => Result) =>
      writeTransaction(database, write),
    target(id: string) {
      return database
        .prepare(`
        SELECT p.type, p.lifecycle, o.id AS opportunityId, a.id AS accountId, o.name AS opportunityName, a.name AS accountName
        FROM povs p JOIN opportunities o ON p.opportunity_id = o.id
        JOIN accounts a ON o.account_id = a.id WHERE p.id = ?
      `)
        .get(id);
    },
    requestLink: (id: string) =>
      database
        .prepare(`
      SELECT pov_id AS povId FROM environment_links WHERE source_system = 'eval_instances' AND external_id = ?
    `)
        .get(id)?.povId,
    accept(
      request: EvalRequest,
      instance: EvalInstance,
      povId: string,
      at: string,
    ) {
      const requestId = request.key.externalId;
      const requestNew = insertSourceRecord(database, request, at);
      const instanceNew = insertSourceRecord(database, instance, at);
      database
        .prepare(`
        INSERT INTO eval_requests(external_id, status, requested_on, applicable_platforms_json)
        VALUES (?, ?, ?, ?) ON CONFLICT(external_id) DO NOTHING
      `)
        .run(
          requestId,
          request.status,
          request.requestedOn ?? null,
          JSON.stringify(request.applicablePlatforms),
        );
      database
        .prepare(`
        INSERT INTO eval_instances(external_id, request_id, platform, status, provisioned_on, retired_on)
        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(external_id) DO NOTHING
      `)
        .run(
          instance.key.externalId,
          requestId,
          instance.platform,
          instance.status,
          instance.provisionedOn ?? null,
          instance.retiredOn ?? null,
        );
      const linked =
        database
          .prepare(`
        INSERT INTO environment_links(source_system, external_id, pov_id, linked_at)
        VALUES ('eval_instances', ?, ?, ?) ON CONFLICT(source_system, external_id) DO NOTHING
      `)
          .run(requestId, povId, at).changes !== 0;
      return { linked, newCount: Number(requestNew) + Number(instanceNew) };
    },
    recordSync(input: {
      id: string;
      startedAt: string;
      finishedAt: string;
      newCount: number;
      revision: number;
    }) {
      database
        .prepare(`
        INSERT INTO sync_runs(id, source_system, source_mode, source_label, status, started_at, finished_at, processed_count, matched_count, new_count)
        VALUES (?, 'eval_instances', 'offline', 'fixture', 'succeeded', ?, ?, 2, 2, ?)
      `)
        .run(input.id, input.startedAt, input.finishedAt, input.newCount);
      database
        .prepare(`
        INSERT INTO source_sync_state(source_system, last_attempt_id, last_success_id) VALUES ('eval_instances', ?, ?)
        ON CONFLICT(source_system) DO UPDATE SET last_attempt_id = excluded.last_attempt_id, last_success_id = excluded.last_success_id
      `)
        .run(input.id, input.id);
      database
        .prepare(
          "UPDATE workspace_state SET staged_source_revision = ? WHERE id = 1",
        )
        .run(input.revision);
    },
  };
}
