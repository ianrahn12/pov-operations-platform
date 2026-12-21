# Formal Agent Readiness: verified comparison

These are archived official submissions and successful storage receipts, not a newly scored assessment. Criterion scores and rationales are unchanged; session identifiers and Factory dashboard links are omitted so reviewers can inspect the evidence in this repository.

| Stage | Commit | Report ID | Level | Passing | Failed | Skipped |
| --- | --- | --- | --- | --- | --- | --- |
| [Original main](readiness-baseline.json) | 620389bcee1bf3ddbe81a8dd789d3ff397a3550a | 11beea75-6a3d-4f1c-9e5e-50811a135ba7 | 3 | 31/74 (41.9%) | 43 | 10 |
| Branch assessment | 2e4b1582e5702fdc47b5c50c0f8b71f5b58d3841 | 1e7629cb-bb8e-4623-bd0b-cbafbf55638f | 3 | 34/74 (45.9%) | 40 | 10 |
| [Merged main](readiness-merged-main.json) | fe620e4764aab5fe326792bd3047ad32ebb975a7 | 23391286-bdfe-4445-a9ee-210ea795d4fd | 3 | 34/74 (45.9%) | 40 | 10 |

[PR #15](https://github.com/ianrahn12/pov-operations-platform/pull/15) added CODEOWNERS, a bug-report template, a PR template and targeted ignore rules. The official reports changed `codeowners`, `issue_templates` and `pr_templates` from 0/1 to 1/1. The other 81 score pairs did not change. The branch and merged-main reports had identical scores.

Targeted IDE ignores earned no additional point. Shared editor configuration was intentionally preserved. CODEOWNERS identifies the existing owner but does not require owner approval or change branch protection.

Why this matters: clearer ownership and reproducible intake/review help people and agents make accountable changes. Level 3, Standardized, measures development-process readiness, not enterprise security, application correctness or production acceptance.

The assessments did not run tests or launch the app. Test runnability was skipped under the static audit contract; interactive QA runnability passed through a documentation fallback. Implementation tests/CI are separate evidence. These reports assess the named commits, not subsequent changes.
