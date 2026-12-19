import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { SourceMode } from "../config.ts";
import type { SourceIssue, SourceRun } from "../contracts/source-workspace.ts";
import type {
  SourceKey,
  SourceModeLabel,
  SourceRecord,
  SourceSystem,
} from "../contracts/sources.ts";

export function sourceStore(db: DatabaseSync) {
  function parse(
    key: SourceKey,
    row: {
      facts?: unknown;
      kind?: unknown;
      provenance?: unknown;
      revision?: unknown;
    },
  ) {
    return {
      ...JSON.parse(String(row.facts)),
      key,
      kind: row.kind,
      provenance: row.provenance,
      ...(row.revision === null ? {} : { revision: row.revision }),
    } as SourceRecord;
  }
  function read(key: SourceKey) {
    const row = db
      .prepare(`
      SELECT kind, provenance, revision, facts_json AS facts FROM source_records
      WHERE source_system = ? AND external_id = ?
    `)
      .get(key.source, key.externalId);
    return row ? parse(key, row) : undefined;
  }

  return {
    read,
    all(source: SourceSystem) {
      return db
        .prepare(
          "SELECT external_id AS id, kind, provenance, revision, facts_json AS facts FROM source_records WHERE source_system = ? ORDER BY external_id",
        )
        .all(source)
        .map((row) => parse({ source, externalId: String(row.id) }, row));
    },
    save(record: SourceRecord, at: string) {
      const { key, kind, provenance, revision, ...facts } = record;
      return (
        db
          .prepare(`
        INSERT INTO source_records(source_system, external_id, kind, provenance, revision, facts_json, accepted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(source_system, external_id) DO UPDATE SET
          revision = excluded.revision, facts_json = excluded.facts_json, accepted_at = excluded.accepted_at
        WHERE revision IS NOT excluded.revision OR facts_json IS NOT excluded.facts_json
      `)
          .run(
            key.source,
            key.externalId,
            kind,
            provenance,
            revision ?? null,
            JSON.stringify(facts),
            at,
          ).changes !== 0
      );
    },
    checkpoint(source: SourceSystem) {
      return db
        .prepare(
          "SELECT checkpoint FROM source_sync_state WHERE source_system = ?",
        )
        .get(source)?.checkpoint as string | null | undefined;
    },
    lastSuccess(source: SourceSystem) {
      return db
        .prepare(`
        SELECT r.finished_at AS at FROM source_sync_state s JOIN sync_runs r ON r.id = s.last_success_id
        WHERE s.source_system = ?
      `)
        .get(source)?.at as string | undefined;
    },
    attempt(source: SourceSystem) {
      const row = db
        .prepare(`
        SELECT r.status, r.started_at AS startedAt, r.finished_at AS finishedAt, r.sanitized_error AS error,
          r.processed_count AS processed, r.matched_count AS matched, r.new_count AS added,
          r.unmatched_count AS unmatched, r.conflicting_count AS conflicting
        FROM source_sync_state s JOIN sync_runs r ON r.id = s.last_attempt_id WHERE s.source_system = ?
      `)
        .get(source);
      return row as SourceRun | undefined;
    },
    finish(
      source: SourceSystem,
      mode: SourceMode,
      label: SourceModeLabel,
      run: SourceRun,
      checkpoint?: string,
    ) {
      const id = randomUUID();
      db.prepare(`
        INSERT INTO sync_runs(id, source_system, source_mode, source_label, status, started_at, finished_at,
          processed_count, matched_count, new_count, unmatched_count, conflicting_count, sanitized_error)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        source,
        mode,
        label,
        run.status,
        run.startedAt,
        run.finishedAt,
        run.processed,
        run.matched,
        run.added,
        run.unmatched,
        run.conflicting,
        run.error,
      );
      db.prepare(`
        INSERT INTO source_sync_state(source_system, last_attempt_id, last_success_id, checkpoint)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(source_system) DO UPDATE SET last_attempt_id = excluded.last_attempt_id,
          last_success_id = COALESCE(excluded.last_success_id, last_success_id),
          checkpoint = COALESCE(excluded.checkpoint, checkpoint)
      `).run(
        source,
        id,
        run.status === "succeeded" ? id : null,
        checkpoint ?? null,
      );
    },
    flag(
      key: SourceKey,
      input: Omit<SourceIssue, "id" | "source" | "externalId">,
      at: string,
    ) {
      db.prepare(`
        INSERT INTO reconciliation_issues(id, issue_key, kind, source_system, external_id, pov_id, opportunity_id,
          details, first_seen_at, last_seen_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(issue_key) DO UPDATE SET status = CASE
          WHEN status = 'dismissed' AND details = excluded.details AND pov_id IS excluded.pov_id
            AND opportunity_id IS excluded.opportunity_id THEN status ELSE 'open' END,
          pov_id = excluded.pov_id, opportunity_id = excluded.opportunity_id, details = excluded.details,
          last_seen_at = excluded.last_seen_at
      `).run(
        randomUUID(),
        JSON.stringify([key.source, key.externalId, input.kind]),
        input.kind,
        key.source,
        key.externalId,
        input.povId,
        input.opportunityId,
        input.details,
        at,
        at,
      );
    },
    clearIssues(key: SourceKey, at: string) {
      db.prepare(`
        UPDATE reconciliation_issues SET status = 'resolved', decided_at = ?, disposition = 'source_corrected'
        WHERE source_system = ? AND external_id = ? AND status = 'open'
      `).run(at, key.source, key.externalId);
    },
    issues(povId?: string) {
      const select = `SELECT id, kind, source_system AS source, external_id AS externalId, pov_id AS povId,
        opportunity_id AS opportunityId, details FROM reconciliation_issues WHERE status = 'open'`;
      return (
        povId === undefined
          ? db.prepare(`${select} ORDER BY first_seen_at, id`).all()
          : db
              .prepare(`${select} AND pov_id = ? ORDER BY first_seen_at, id`)
              .all(povId)
      ) as Omit<SourceIssue, "candidates">[];
    },
  };
}
