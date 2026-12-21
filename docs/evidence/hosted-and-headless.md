# Hosted and headless evidence: scope and limits

## Hosted application

[Live application](https://pov-operations-platform-production.up.railway.app) · [Public health endpoint](https://pov-operations-platform-production.up.railway.app/healthz)

Since [PR #19](https://github.com/ianrahn12/pov-operations-platform/pull/19), the health endpoint also reports the deployed commit, using the `RAILWAY_GIT_COMMIT_SHA` value that Railway provides. On 2026-12-21, after PR #19 merged, an unauthenticated read-only health GET returned HTTP 200 and `{"status":"ok","commit":"5b50189b471b63e2ebcb82337d7d73dea8cf6d43"}`. The endpoint shows whichever commit is live, so later merges report later commits.

Earlier authorized HTTPS verification on 2026-12-20 confirmed the a208a4946161763d5df778be179e91c5e88de1e8 release and a 24-POV hosted cohort on Railway persistent storage:

- Administrator registry: 24 POVs; SE personal workspace: 12 owned POVs; manager team workspace: 24.
- Reporting: 13 open + 11 closures = 24; 1,800 minutes across 36 effort entries.
- Two Eval Instances and Labs sync cycles retained 12 requests, 24 members, 12 Labs grants and 24 POVs, with no added/conflicting/unmatched records.
- Database integrity was OK; foreign-key checks were clean.

These are sanitized historical verification results, not a new sign-in or full browser acceptance, and they were not repeated on later commits. No access code, cookie, database, credential identifier or provider payload is included.

## Two headless agents

Two GitHub Actions workflows run `droid exec` after changes reach main. In both, Droid can only read files (Read, Glob and Grep). Their results are advisory: neither agent approves a release, and the tests remain the correctness gate. Since PR #19, a separate job posts the checked result on the merged pull request. Only that job can write to pull requests.

## Release Impact

After Readiness CI passes on a push to main, the [workflow](../../.github/workflows/release-impact.yml) runs Droid with the [prompt](../qa/release-impact.md), the commit message, the full list of changed files and up to 60,000 bytes of the diff. All nine runs so far started automatically after CI and succeeded; no person dispatched or reran them. A person had approved the workflow in [installation PR #11](https://github.com/ianrahn12/pov-operations-platform/pull/11), before [application PR #12](https://github.com/ianrahn12/pov-operations-platform/pull/12).

| Run | Commit | Observed result |
| --- | --- | --- |
| [#2 (50676591398)](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50676591398) | a208a49, after [CI 50676518653](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50676518653) | MATERIAL. The [generated report is preserved unchanged](headless-release-impact-output.md); see the warning below. |
| [#8 (50729837651)](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50729837651) | 71eede1, after [CI 50729770671](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50729770671) | ROUTINE, shown in the run summary. |
| [#9 (50864719483)](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50864719483) | 5b50189, after [CI 50864528191](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50864528191) | MATERIAL. The report passed the new check and was [posted on PR #19](https://github.com/ianrahn12/pov-operations-platform/pull/19#issuecomment-7921760213), naming eight changed files. |

Since PR #19, the report must begin with a `RISK: ROUTINE` or `RISK: MATERIAL` line and a `FILES:` line. The [check script](../../scripts/release-impact-check.mjs) rejects the report unless the rating is valid and every listed file changed in that merge. It does not check the report's other statements.

**Warning about run #2.** Its report predates the check. It discloses that its supplied diff was truncated. Its claim that staged advance/replay actions remain publicly supported is not a confirmed fact: the reviewed public API rejects those actions; internal/test helpers are distinct. Do not use that generated statement as release evidence.

## Business Logic Assurance

On each push to main, the [workflow](../../.github/workflows/business-logic-assurance.yml) first runs the offline tests. If they pass, Droid reviews five business-rule areas (reconciliation, scope, reporting, attribution and notifications) in a snapshot of the commit, citing up to three `src/` or `test/` lines for each. The [validator](../../scripts/assurance-report.mjs) publishes the result only if every case is well formed and every cited line exists in the snapshot. Otherwise it rejects the whole report and the run fails. It does not check that a cited line supports the claim.

| Run | Commit | Observed result |
| --- | --- | --- |
| [#14 (50729770700)](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50729770700) | 71eede1 | All five areas supported, with 15 citations. |
| [#15 (50864528302)](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50864528302) | 5b50189 | All five areas supported, with 15 citations, and [posted on PR #19](https://github.com/ianrahn12/pov-operations-platform/pull/19#issuecomment-7921762128). |

Across the 15 normal runs (#1–#15), the validator published 9 results, and every one rated all five areas supported. It rejected the other 6: #4, #6, #7, #10, #11 and #12. In each of those, Droid completed and the run summary says "Droid completed, but the advisory result lacked valid scoped evidence." The workflow does not keep Droid's raw answer, so the reason for each rejection cannot be seen.

### Broken-rule test

PR #19 added a manual broken-rule test. It applies [a patch](../../scripts/assurance-canary.patch) to the copy Droid reviews, so closed POVs credit the current team and primary SE instead of those captured at closure. The run's tests still use the unmodified commit. In a local check before the merge, the patch made 1 of 121 tests fail ("dated technical closures use frozen credit and exactly four decisions"). A correct review must not mark `attribution` as supported. Broken-rule runs never post a pull request comment.

| Run | Commit | Observed result |
| --- | --- | --- |
| [#16 (50865346646)](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50865346646) | 5b50189 | Droid completed; the validator rejected the report. |
| [#17 (50865842689)](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50865842689) | 5b50189 | Droid completed; the validator rejected the report. |
| [#18 (50866290374)](https://github.com/ianrahn12/pov-operations-platform/actions/runs/50866290374) | 5b50189 | Droid completed; the validator rejected the report. |

So far the broken-rule test has produced no checked result: it has neither caught the broken rule nor marked it supported. The normal run on the same commit (#15) passed validation. Until a broken-rule run produces a checked result, there is no evidence that this agent catches a broken business rule.
