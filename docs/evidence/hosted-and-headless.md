# Hosted and headless evidence: scope and limits

## Hosted application

[Live application](https://pov-operations-platform-production.up.railway.app) · [Public health endpoint](https://pov-operations-platform-production.up.railway.app/healthz)

An unauthenticated read-only health GET during this documentation task returned HTTP 200 and `{"status":"ok"}`. It exposes no commit/version, so the latest deployed commit is **not verified**.

Earlier authorized HTTPS verification on 2026-12-20 confirmed the a208a4946161763d5df778be179e91c5e88de1e8 release and a 24-POV hosted cohort on Railway persistent storage:

- Administrator registry: 24 POVs; SE personal workspace: 12 owned POVs; manager team workspace: 24.
- Reporting: 13 open + 11 closures = 24; 1,800 minutes across 36 effort entries.
- Two Eval Instances and Labs sync cycles retained 12 requests, 24 members, 12 Labs grants and 24 POVs, with no added/conflicting/unmatched records.
- Database integrity was OK; foreign-key checks were clean.

These are sanitized historical verification results, not a new sign-in or full browser acceptance. They do not establish deployment of the later [PR #16](https://github.com/ianrahn12/pov-operations-platform/pull/16) or [PR #17](https://github.com/ianrahn12/pov-operations-platform/pull/17). No access code, cookie, database, credential identifier or provider payload is included.

## Automatic headless release impact

[Installation PR #11](https://github.com/ianrahn12/pov-operations-platform/pull/11) preceded [application PR #12](https://github.com/ianrahn12/pov-operations-platform/pull/12).

| Evidence | Observed result |
| --- | --- |
| [Main CI 50676518653](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50676518653) | Push, attempt 1, success at a208a49 |
| [Release Impact Assessment 50676591398](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50676591398) | `workflow_run`, attempt 1, success at the same SHA; completed 2026-12-20 20:35:26 UTC |
| [Workflow](../../.github/workflows/release-impact.yml) and [prompt](../qa/release-impact.md) | Read-only `droid exec` after successful main-push CI, writing an Actions summary |
| [Preserved generated output](headless-release-impact-output.md) | Six-section MATERIAL change-impact report, not a reconstruction |

No person dispatched or reran that assessment. A person had previously approved the workflow and merge. It produces advisory change impact, not deployment approval or certification.

The original output is preserved unchanged. It discloses a truncated supplied diff. Its claim that staged advance/replay actions remain publicly supported is not a confirmed fact: the reviewed public API rejects those actions; internal/test helpers are distinct. Do not use that generated statement as release evidence.

## Separate Business Logic Assurance

Earlier report validation failed and the owner deferred further assurance work. Current [workflow run 50724025361](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50724025361) has successful deterministic and assurance job metadata on df6df07. That observable job status is **not** a validated assurance report: its output was not inspected in this documentation task, and the earlier report-validation limitation is not treated as resolved.
